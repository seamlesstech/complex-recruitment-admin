import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";
import { assignmentRuleMessage } from "@/lib/team/assignment-errors";
import { isViewerSession } from "@/lib/auth/viewer-access";
import { viewerCount, viewerOwner, viewerRows } from "@/lib/viewer/projection";
import type { JobDraft } from "@/lib/jobs/draft";
import type { Job, JobStatus } from "@/lib/domain/types";
import {
  closingDateFromDb,
  closingDateToDb,
  editorEnumFieldsFromDb,
  employmentTypeToDb,
  formatPayValueForEditor,
  jobStatusFromDb,
  jobStatusToDb,
  parsePayValue,
  payTypeToDb,
  workPatternToDb,
  workplaceTypeToDb,
} from "./enums";
import type {
  CreateEmployerResult,
  JobEditorData,
  JobEditorResult,
  JobLifecycleResult,
  OptionItem,
} from "./types";

export { getAssignableOwnerOptions, getSectorOptions } from "@/lib/lookups/queries";

/**
 * The reusable Supabase operational-data pattern this module establishes
 * (to be repeated for Candidates, Applications, Staff Requests, Enquiries):
 *   - "server-only" module, plain async functions — no repository framework.
 *   - Reads run under the caller's own session via createClient() (RLS is
 *     the authorization boundary; no service-role key anywhere here).
 *   - Every function returns/accepts data already in the UI's vocabulary
 *     (Job, JobDraft, JobStatus) — the DB-enum <-> UI-label conversion is
 *     fully contained in ./enums, so components never see a raw DB row.
 *   - Writes are exposed here as plain functions too; only actions.ts
 *     ("use server") wraps them for Client Component consumption.
 */

const JOBS_LIST_SELECT = `
  id,
  reference,
  title,
  location,
  status,
  closing_date,
  created_at,
  owner_id,
  publish_on_website,
  employer:employers!employer_id(name),
  sector:sectors!sector_id(name),
  owner:profiles!owner_id(display_name),
  applications(count)
` as const;

type JobListRow = {
  id: string;
  reference: string;
  title: string;
  location: string | null;
  status: Database["public"]["Enums"]["job_status"];
  closing_date: string | null;
  created_at: string;
  owner_id: string | null;
  publish_on_website: boolean;
  employer: { name: string } | null;
  sector: { name: string } | null;
  owner: { display_name: string } | null;
  applications: { count: number }[] | null;
};

const CLOSING_SOON_WINDOW_DAYS = 7;

function isClosingSoon(closingDateIso: string | null): boolean {
  if (!closingDateIso) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const closing = new Date(`${closingDateIso}T00:00:00`);
  const daysUntil = Math.round((closing.getTime() - today.getTime()) / 86_400_000);
  return daysUntil >= 0 && daysUntil <= CLOSING_SOON_WINDOW_DAYS;
}

function formatClosingDateDisplay(closingDateIso: string | null): string | null {
  if (!closingDateIso) return null;
  const date = new Date(`${closingDateIso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function mapListRowToJob(row: JobListRow): Job {
  return {
    id: row.id,
    reference: row.reference,
    title: row.title,
    client: row.employer?.name ?? "—",
    sector: row.sector?.name ?? "—",
    location: row.location ?? "",
    owner: row.owner?.display_name ?? null,
    ownerId: row.owner_id,
    publishOnWebsite: row.publish_on_website,
    applicationsCount: row.applications?.[0]?.count ?? 0,
    status: jobStatusFromDb[row.status],
    closingDate: formatClosingDateDisplay(row.closing_date),
    closingSoon: row.status === "open" && isClosingSoon(row.closing_date),
    createdAt: row.created_at,
  };
}

/**
 * Non-archived jobs, newest first, with related sector/employer/owner names
 * already resolved and the live application count attached — never raw
 * UUIDs, never a stored applications_count column. archived_at is filtered
 * explicitly here (not left to RLS alone) because admin-tier roles are
 * allowed to SELECT archived rows under RLS for other purposes; the
 * operational Jobs list must never show them regardless of role.
 *
 * Filtering/search on this list happens client-side over this full result
 * set (see (admin)/jobs/page.tsx) — an accepted MVP trade-off while job
 * volume is small; move to server-side filtering when scale warrants it.
 */
export async function getJobs(): Promise<Job[]> {
  if (await isViewerSession()) return getJobsForViewer();
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("jobs")
    .select(JOBS_LIST_SELECT)
    .is("archived_at", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  if (error) {
    console.error("getJobs failed:", error);
    throw new Error("Could not load jobs.");
  }

  return (data as unknown as JobListRow[]).map(mapListRowToJob);
}

/**
 * Phase 5C: what a Viewer may see of a vacancy. `viewer_jobs` carries the reference, title, status,
 * publication flag, dates, counts, employer and sector names and whether it is assigned (not to whom);
 * no description, requirements, pay, location, instructions or owner identity. The application count is
 * computed in the view (a Viewer cannot read applications). No fallback to the base table.
 */
async function getJobsForViewer(): Promise<Job[]> {
  const supabase = await createClient();
  const result = await supabase
    .from("viewer_jobs")
    .select("id, reference, title, status, closing_date, created_at, assigned, employer_name, sector_name, application_count")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  return viewerRows(result, "getJobsForViewer").map((row) => {
    const status = row.status as Database["public"]["Enums"]["job_status"];
    return {
      id: row.id as string,
      reference: row.reference as string,
      title: row.title as string,
      client: row.employer_name ?? "—",
      sector: row.sector_name ?? "—",
      location: "",
      owner: viewerOwner(row.assigned),
      // A Viewer never learns who owns a vacancy; they get no row actions, so nothing reads these.
      ownerId: null,
      publishOnWebsite: false,
      applicationsCount: row.application_count ?? 0,
      status: jobStatusFromDb[status],
      closingDate: formatClosingDateDisplay(row.closing_date),
      closingSoon: status === "open" && isClosingSoon(row.closing_date),
      createdAt: row.created_at as string,
    };
  });
}

function localIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Dashboard Jobs summary: the count of non-archived Open jobs, plus the Open
 * jobs whose closing date falls within the same CLOSING_SOON_WINDOW_DAYS
 * window the Jobs list uses for its "closing soon" signal.
 */
export async function getOpenJobsSummary(): Promise<{
  openCount: number;
  closingSoon: { id: string; title: string; employer: string }[];
}> {
  const supabase = await createClient();

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const windowEnd = new Date(today);
  windowEnd.setDate(windowEnd.getDate() + CLOSING_SOON_WINDOW_DAYS);

  if (await isViewerSession()) {
    const [openResult, closingResult] = await Promise.all([
      supabase.from("viewer_jobs").select("id", { count: "exact", head: true }).eq("status", "open"),
      supabase
        .from("viewer_jobs")
        .select("id, title, employer_name")
        .eq("status", "open")
        .gte("closing_date", localIsoDate(today))
        .lte("closing_date", localIsoDate(windowEnd))
        .order("closing_date", { ascending: true }),
    ]);
    return {
      openCount: viewerCount(openResult, "getOpenJobsSummary (viewer)"),
      closingSoon: viewerRows(closingResult, "getOpenJobsSummary (viewer)").map((row) => ({
        id: row.id as string,
        title: row.title as string,
        employer: row.employer_name ?? "—",
      })),
    };
  }

  const [openResult, closingResult] = await Promise.all([
    supabase
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("status", "open")
      .is("archived_at", null),
    supabase
      .from("jobs")
      .select("id, title, employer:employers!employer_id(name)")
      .eq("status", "open")
      .is("archived_at", null)
      .gte("closing_date", localIsoDate(today))
      .lte("closing_date", localIsoDate(windowEnd))
      .order("closing_date", { ascending: true }),
  ]);

  const error = openResult.error ?? closingResult.error;
  if (error) {
    console.error("getOpenJobsSummary failed:", error);
    throw new Error("Could not load job counts.");
  }

  return {
    openCount: openResult.count ?? 0,
    closingSoon: (closingResult.data ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      employer: row.employer?.name ?? "—",
    })),
  };
}

export async function getEmployerOptions(): Promise<OptionItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("employers")
    .select("id, name")
    .is("archived_at", null)
    .order("name");

  if (error) {
    console.error("getEmployerOptions failed:", error);
    throw new Error("Could not load employers.");
  }
  return data;
}

type JobEditRow = {
  id: string;
  reference: string;
  title: string;
  employer_id: string;
  sector_id: string | null;
  location: string | null;
  workplace_type: Database["public"]["Enums"]["workplace_type"];
  vacancies_count: number;
  employment_type: Database["public"]["Enums"]["employment_type"] | null;
  work_pattern: Database["public"]["Enums"]["work_pattern"] | null;
  pay_type: Database["public"]["Enums"]["pay_type"] | null;
  pay_from: number | null;
  pay_to: number | null;
  summary: string | null;
  description: string | null;
  responsibilities: string | null;
  requirements: string | null;
  benefits: string | null;
  application_instructions: string | null;
  closing_date: string | null;
  status: Database["public"]["Enums"]["job_status"];
  publish_on_website: boolean;
  owner_id: string | null;
  created_by_profile: { display_name: string } | null;
};

/** Returns null when the row doesn't exist, was archived, or RLS denies it. */
export async function getJobForEditor(id: string): Promise<JobEditorData | null> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("jobs")
    .select(`
      id, reference, title, employer_id, sector_id, location, workplace_type,
      vacancies_count, employment_type, work_pattern, pay_type, pay_from, pay_to,
      summary, description, responsibilities, requirements, benefits,
      application_instructions, closing_date, status, publish_on_website, owner_id,
      created_by_profile:profiles!created_by(display_name)
    `)
    .eq("id", id)
    .is("archived_at", null)
    .maybeSingle();

  if (error) {
    console.error("getJobForEditor failed:", error);
    throw new Error("Could not load this job.");
  }
  if (!data) return null;

  const row = data as unknown as JobEditRow;
  const enumFields = editorEnumFieldsFromDb(row);

  const draft: JobDraft = {
    title: row.title,
    sector: row.sector_id ?? "",
    client: row.employer_id,
    reference: row.reference,
    location: row.location ?? "",
    workplaceType: enumFields.workplaceType,
    vacancies: row.vacancies_count,
    employmentType: enumFields.employmentType,
    workPattern: enumFields.workPattern,
    payType: enumFields.payType,
    payFrom: formatPayValueForEditor(row.pay_from),
    payTo: formatPayValueForEditor(row.pay_to),
    summary: row.summary ?? "",
    description: row.description ?? "",
    responsibilities: row.responsibilities ?? "",
    requirements: row.requirements ?? "",
    benefits: row.benefits ?? "",
    closingDate: closingDateFromDb(row.closing_date),
    applicationInstructions: row.application_instructions ?? "",
    owner: row.owner_id ?? "",
    publishOnWebsite: row.publish_on_website,
  };

  const { count: applicationsCount, error: countError } = await supabase
    .from("applications")
    .select("id", { count: "exact", head: true })
    .eq("job_id", id);

  if (countError) {
    console.error("getJobForEditor application count failed:", countError);
    throw new Error("Could not load this job.");
  }

  return {
    draft,
    status: jobStatusFromDb[row.status],
    applicationsCount: applicationsCount ?? 0,
    createdBy: row.created_by_profile?.display_name ?? "Unknown",
  };
}

function draftToJobsRow(
  draft: JobDraft,
  status: JobStatus,
): Omit<Database["public"]["Tables"]["jobs"]["Insert"], "reference" | "created_by"> {
  return {
    title: draft.title.trim(),
    employer_id: draft.client,
    sector_id: draft.sector || null,
    location: draft.location.trim() || null,
    workplace_type: workplaceTypeToDb[draft.workplaceType],
    vacancies_count: draft.vacancies,
    employment_type: draft.employmentType ? employmentTypeToDb[draft.employmentType] : null,
    work_pattern: workPatternToDb[draft.workPattern],
    pay_type: payTypeToDb[draft.payType],
    pay_from: parsePayValue(draft.payFrom),
    pay_to: parsePayValue(draft.payTo),
    summary: draft.summary.trim() || null,
    description: draft.description.trim() || null,
    responsibilities: draft.responsibilities.trim() || null,
    requirements: draft.requirements.trim() || null,
    benefits: draft.benefits.trim() || null,
    application_instructions: draft.applicationInstructions.trim() || null,
    closing_date: closingDateToDb(draft.closingDate),
    status: jobStatusToDb[status],
    publish_on_website: draft.publishOnWebsite,
    owner_id: draft.owner || null,
  };
}

/**
 * created_by is set here, server-side, from the authenticated caller's own
 * profile id — never trusted from the client. `reference` is never supplied;
 * the jobs_set_reference trigger (Postgres) is the only source of JOB-xxxx
 * references. The generated Insert type marks `reference` as required
 * because it doesn't know about that trigger — the cast below is the
 * documented escape hatch for that one known, deliberate mismatch.
 */
export async function createJob(
  draft: JobDraft,
  status: JobStatus,
  createdByProfileId: string,
): Promise<JobEditorResult> {
  const supabase = await createClient();

  const row = {
    ...draftToJobsRow(draft, status),
    created_by: createdByProfileId,
  } as Database["public"]["Tables"]["jobs"]["Insert"];

  const { data, error } = await supabase
    .from("jobs")
    .insert(row)
    .select("id, reference")
    .single();

  if (error) {
    console.error("createJob failed:", error.code);
    const rule = assignmentRuleMessage(error);
    if (rule) return { ok: false, error: rule };
    if (error.code === "42501") {
      // A Recruiter may leave a new vacancy unassigned or assign it to themselves only.
      return { ok: false, error: "You can leave a new vacancy unassigned or assign it to yourself only." };
    }
    return { ok: false, error: "Could not create the job. Please try again." };
  }

  return { ok: true, id: data.id, reference: data.reference };
}

export async function updateJob(
  id: string,
  draft: JobDraft,
  status: JobStatus,
  /** Phase 5D: false for non-administrators, whose ownership changes only through claim/release. */
  changeOwner: boolean,
): Promise<JobEditorResult> {
  const supabase = await createClient();

  const row = draftToJobsRow(draft, status);
  if (!changeOwner) delete (row as { owner_id?: unknown }).owner_id;

  const { data, error } = await supabase
    .from("jobs")
    .update(row)
    .eq("id", id)
    .select("id, reference")
    .single();

  if (error) {
    console.error("updateJob failed:", error.code);
    const rule = assignmentRuleMessage(error);
    if (rule) return { ok: false, error: rule };
    // PGRST116: no row matched. The vacancy was filtered out by row-level security (another Recruiter's
    // vacancy, or one that was archived) so nothing was saved, and the user must not be told otherwise.
    if (error.code === "PGRST116" || error.code === "42501") {
      return { ok: false, error: "You can only change vacancies you own or that are unassigned. This one wasn't saved." };
    }
    return { ok: false, error: "Could not save changes. Please try again." };
  }

  return { ok: true, id: data.id, reference: data.reference };
}

/**
 * The single canonical close-job operation — the Jobs list three-dot menu
 * and the Job Detail "Close job" CTA both call this via closeJobAction, so
 * there is exactly one code path that can transition a job to Closed.
 *
 * publish_on_website is cleared at the same time: status = 'open' is
 * already required for a job to appear in public_jobs, so this isn't what
 * removes it from the site, but leaving the flag on would silently
 * re-publish the job the moment anyone re-opened it in future without
 * noticing. Clearing it here makes re-publication an explicit decision.
 *
 * Only a job that is genuinely still Open can be closed — the update's
 * `.eq("status", "open")` guards against a stale client racing a second
 * close (or closing an already-Closed/Draft job) into a false "success".
 */
export async function closeJob(id: string): Promise<JobLifecycleResult> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("jobs")
    .update({ status: "closed", publish_on_website: false })
    .eq("id", id)
    .eq("status", "open")
    .select("id")
    .maybeSingle();

  if (error) {
    console.error("closeJob failed:", error.code);
    const rule = assignmentRuleMessage(error);
    if (rule) return { ok: false, error: rule };
    return { ok: false, error: "Could not close this job. Please try again." };
  }

  if (!data) {
    return { ok: false, error: "This job is no longer open, or you don't have permission to close it." };
  }

  return { ok: true };
}

/**
 * The single canonical reopen-job operation — the counterpart to closeJob,
 * called the same way from both the list menu and the Job Detail CTA via
 * reopenJobAction. Only sets status back to 'open'; publish_on_website is
 * deliberately left untouched (closeJob already forces it false, and only
 * closeJob's own transition can produce a Closed row, so it is already
 * false here) — reopening a historical vacancy must never make it publicly
 * visible again on its own. Republishing is a separate, explicit decision
 * via the existing publication toggle in the Job Editor.
 *
 * Only a job that is genuinely still Closed can be reopened — the same
 * guarded-update shape as closeJob.
 */
export async function reopenJob(id: string): Promise<JobLifecycleResult> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("jobs")
    .update({ status: "open" })
    .eq("id", id)
    .eq("status", "closed")
    .select("id")
    .maybeSingle();

  if (error) {
    console.error("reopenJob failed:", error.code);
    const rule = assignmentRuleMessage(error);
    if (rule) return { ok: false, error: rule };
    return { ok: false, error: "Could not reopen this job. Please try again." };
  }

  if (!data) {
    return { ok: false, error: "This job is no longer closed, or you don't have permission to reopen it." };
  }

  return { ok: true };
}

export async function createEmployer(
  name: string,
  location: string,
  createdByProfileId: string,
): Promise<CreateEmployerResult> {
  const trimmedName = name.trim();
  if (!trimmedName) {
    return { ok: false, error: "Employer name is required." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("employers")
    .insert({
      name: trimmedName,
      location: location.trim() || null,
      created_by: createdByProfileId,
    })
    .select("id, name")
    .single();

  if (error) {
    console.error("createEmployer failed:", error.code);
    return { ok: false, error: "Could not create the employer. Please try again." };
  }

  return { ok: true, employer: data };
}

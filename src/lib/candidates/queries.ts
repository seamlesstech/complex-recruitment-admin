import "server-only";
import { createClient } from "@/lib/supabase/server";
import { UUID_PATTERN } from "@/lib/format";
import type { Database } from "@/lib/supabase/database.types";
import type { NoteRecord } from "@/lib/domain/detail";
import type { Candidate, CandidateApplication } from "@/lib/domain/types";
import { applicationStatusFromDb } from "@/lib/applications/enums";
import { documentFileType } from "@/lib/documents/labels";
import {
  resolveCandidateDocumentsAccess,
  showsVersionHistory,
  type DocumentsAccess,
} from "@/lib/documents/access-state";
import { candidateDocumentContext } from "@/lib/documents/context-labels";
import { resolveCurrentProfile } from "@/lib/auth/profile";
import { isViewerSession } from "@/lib/auth/viewer-access";
import { viewerCount, viewerOwner, viewerRows } from "@/lib/viewer/projection";
import { assignmentRuleMessage } from "@/lib/team/assignment-errors";
import { availabilityFromDb, availabilityToDb } from "./enums";
import type { CandidateDetailData, CreateCandidateResult } from "./types";
import { interpretCandidateUpdate } from "./update-result";

export { getAssignableOwnerOptions, getSectorOptions } from "@/lib/lookups/queries";

/**
 * Same reusable pattern established in src/lib/jobs/queries.ts:
 *   - "server-only", plain async functions, no repository framework.
 *   - Reads run under the caller's own session (RLS is the boundary).
 *   - Functions return/accept UI-vocabulary shapes (Candidate, NoteRecord);
 *     the DB-enum <-> UI-label conversion is fully contained in ./enums.
 *
 * getSectorOptions()/getAssignableOwnerOptions() now live in lib/lookups/queries.ts
 * (extracted when Applications became the third domain needing them) and
 * are re-exported above so existing import sites are unchanged.
 */

function formatLastActivity(iso: string | null): string {
  if (!iso) return "No activity yet";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "No activity yet";
  const datePart = date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const timePart = date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${datePart} · ${timePart}`;
}

function formatFullDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

const CANDIDATES_LIST_SELECT = `
  id,
  reference,
  full_name,
  email,
  phone,
  location,
  availability,
  last_activity_at,
  registered_at,
  registration_source,
  owner_id,
  sector:sectors!primary_sector_id(name),
  owner:profiles!owner_id(display_name),
  applications(count)
` as const;

type CandidateListRow = {
  id: string;
  reference: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  location: string | null;
  availability: Database["public"]["Enums"]["candidate_availability"];
  last_activity_at: string | null;
  registered_at: string;
  registration_source: string | null;
  owner_id: string | null;
  sector: { name: string } | null;
  owner: { display_name: string } | null;
  applications: { count: number }[] | null;
};

function mapListRowToCandidate(row: CandidateListRow): Candidate {
  return {
    id: row.id,
    reference: row.reference,
    name: row.full_name,
    email: row.email ?? "",
    phone: row.phone ?? "",
    location: row.location ?? "",
    sector: row.sector?.name ?? "—",
    owner: row.owner?.display_name ?? null,
    availability: availabilityFromDb[row.availability],
    applicationCount: row.applications?.[0]?.count ?? 0,
    lastActivityAt: formatLastActivity(row.last_activity_at),
    registeredAt: row.registered_at,
    source: row.registration_source ?? "Not recorded",
  };
}

/**
 * Non-archived candidates, newest-registered first, with sector/owner names
 * already resolved and a live application count — never a stored count,
 * never a raw UUID. archived_at is filtered explicitly here (not left to
 * RLS alone) for the same reason as Jobs: admin-tier roles can SELECT
 * archived rows under RLS for other purposes, but the operational list
 * must never show them regardless of role.
 */
export async function getCandidates(): Promise<Candidate[]> {
  if (await isViewerSession()) return getCandidatesForViewer();
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("candidates")
    .select(CANDIDATES_LIST_SELECT)
    .is("archived_at", null)
    .order("registered_at", { ascending: false })
    .order("id", { ascending: false });

  if (error) {
    console.error("getCandidates failed:", error);
    throw new Error("Could not load candidates.");
  }

  return (data as unknown as CandidateListRow[]).map(mapListRowToCandidate);
}

/**
 * Phase 5C: what a Viewer may see of a candidate. The database gives a Viewer no access to the candidates
 * table; the allow-listed view `viewer_candidates` carries the reference, sector, availability, whether the
 * record is assigned (not to whom), dates, source and an application count, and no name, email, phone or
 * location. The reference stands in for the name. There is no fallback to the base table: if the view is
 * missing the Viewer sees an empty list.
 */
async function getCandidatesForViewer(): Promise<Candidate[]> {
  const supabase = await createClient();
  const result = await supabase
    .from("viewer_candidates")
    .select("id, reference, availability, registered_at, last_activity_at, registration_source, assigned, sector_name, application_count")
    .order("registered_at", { ascending: false })
    .order("id", { ascending: false });

  return viewerRows(result, "getCandidatesForViewer").map((row) => ({
    id: row.id as string,
    reference: row.reference as string,
    name: row.reference as string,
    email: "",
    phone: "",
    location: "",
    sector: row.sector_name ?? "—",
    owner: viewerOwner(row.assigned),
    availability: availabilityFromDb[row.availability as Database["public"]["Enums"]["candidate_availability"]],
    applicationCount: row.application_count ?? 0,
    lastActivityAt: formatLastActivity(row.last_activity_at),
    registeredAt: row.registered_at as string,
    source: row.registration_source ?? "Not recorded",
  }));
}

/** Cheap count-only query for the Dashboard's "Registered candidates" metric. */
export async function getCandidateCount(): Promise<number> {
  const supabase = await createClient();
  if (await isViewerSession()) {
    return viewerCount(
      await supabase.from("viewer_candidates").select("id", { count: "exact", head: true }),
      "getCandidateCount (viewer)",
    );
  }
  const { count, error } = await supabase
    .from("candidates")
    .select("id", { count: "exact", head: true })
    .is("archived_at", null);

  if (error) {
    console.error("getCandidateCount failed:", error);
    throw new Error("Could not load candidate count.");
  }
  return count ?? 0;
}

/** Non-archived candidates registered since the start of the current month (server local time). */
export async function getCandidatesRegisteredThisMonthCount(): Promise<number> {
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const supabase = await createClient();
  if (await isViewerSession()) {
    return viewerCount(
      await supabase
        .from("viewer_candidates")
        .select("id", { count: "exact", head: true })
        .gte("registered_at", monthStart.toISOString()),
      "getCandidatesRegisteredThisMonthCount (viewer)",
    );
  }
  const { count, error } = await supabase
    .from("candidates")
    .select("id", { count: "exact", head: true })
    .is("archived_at", null)
    .gte("registered_at", monthStart.toISOString());

  if (error) {
    console.error("getCandidatesRegisteredThisMonthCount failed:", error);
    throw new Error("Could not load candidate count.");
  }
  return count ?? 0;
}

type ApplicationHistoryRow = {
  id: string;
  reference: string;
  status: Database["public"]["Enums"]["application_status"];
  submitted_at: string;
  read_at: string | null;
  job: { id: string; reference: string; title: string; employer: { name: string } | null } | null;
  owner: { display_name: string } | null;
};

async function getApplicationHistory(
  candidateId: string,
  candidateName: string,
): Promise<CandidateApplication[]> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("applications")
    .select(`
      id, reference, status, submitted_at, read_at,
      job:jobs!job_id(id, reference, title, employer:employers!employer_id(name)),
      owner:profiles!owner_id(display_name)
    `)
    .eq("candidate_id", candidateId)
    .is("archived_at", null)
    .order("submitted_at", { ascending: false });

  if (error) {
    console.error("getApplicationHistory failed:", error);
    throw new Error("Could not load application history.");
  }

  return (data as unknown as ApplicationHistoryRow[])
    .filter((row) => row.job !== null)
    .map((row) => ({
      id: row.id,
      reference: row.reference,
      candidateId,
      candidateName,
      jobId: row.job!.id,
      jobReference: row.job!.reference,
      jobTitle: row.job!.title,
      client: row.job!.employer?.name ?? "—",
      appliedAt: formatFullDate(row.submitted_at),
      owner: row.owner?.display_name ?? null,
      status: applicationStatusFromDb[row.status],
      unread: row.read_at === null,
    }));
}

type NoteRow = {
  id: string;
  body: string;
  created_at: string;
  author: { display_name: string } | null;
};

async function getCandidateNotes(candidateId: string): Promise<NoteRecord[]> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("candidate_notes")
    .select("id, body, created_at, author:profiles!author_id(display_name)")
    .eq("candidate_id", candidateId)
    .is("deleted_at", null)
    .order("created_at", { ascending: true });

  if (error) {
    console.error("getCandidateNotes failed:", error);
    throw new Error("Could not load notes.");
  }

  return (data as unknown as NoteRow[]).map((row) => ({
    id: row.id,
    author: row.author?.display_name ?? "Unknown",
    timestamp: formatLastActivity(row.created_at),
    text: row.body,
  }));
}

type DocumentRow = {
  id: string;
  document_type_id: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  uploaded_at: string;
  expiry_date: string | null;
  is_current: boolean;
  document_type: { name: string } | null;
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

async function getCandidateDocuments(candidateId: string, access: DocumentsAccess) {
  // A role with no document access (Viewer) never queries them; the database would return nothing
  // anyway, and the screen then says so instead of pretending nothing was uploaded.
  if (access.level === "none") return [];
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("candidate_documents")
    .select(`
      id, document_type_id, original_filename, mime_type, size_bytes, uploaded_at, expiry_date, is_current,
      document_type:document_types!document_type_id(name)
    `)
    .eq("candidate_id", candidateId)
    .is("archived_at", null)
    .order("uploaded_at", { ascending: false });

  if (error) {
    console.error("getCandidateDocuments failed:", error);
    throw new Error("Could not load documents.");
  }

  const rows = data as unknown as DocumentRow[];

  // Version numbers per document type, oldest = Version 1 (rows arrive newest first). Only
  // meaningful, and only shown, when the viewer can see every version; a Recruiter limited to one
  // application's CV would otherwise see misleading numbers and learn that other versions exist.
  const showHistory = showsVersionHistory(access);
  const versionOf = new Map<string, number>();
  const seenPerType = new Map<string, number>();
  for (const row of [...rows].reverse()) {
    const next = (seenPerType.get(row.document_type_id) ?? 0) + 1;
    seenPerType.set(row.document_type_id, next);
    versionOf.set(row.id, next);
  }

  return rows.map((row) => {
    const fileType = documentFileType(row.mime_type);
    const context = candidateDocumentContext({
      version: versionOf.get(row.id),
      isCurrent: row.is_current,
      uploaded: formatFullDate(row.uploaded_at),
      showHistory,
    });
    return {
      id: row.id,
      documentId: row.id,
      previewable: row.mime_type === "application/pdf",
      label: row.document_type?.name ?? "Document",
      fileName: row.original_filename,
      fileType,
      fileSize: formatFileSize(row.size_bytes),
      context,
      expiryLabel: row.expiry_date ? `Expires ${formatFullDate(row.expiry_date)}` : undefined,
    };
  });
}

/** Returns null when the row doesn't exist, was archived, or RLS denies it. */
export async function getCandidateForDetail(id: string): Promise<CandidateDetailData | null> {
  if (!UUID_PATTERN.test(id)) return null;

  const supabase = await createClient();

  const { data, error } = await supabase
    .from("candidates")
    .select(CANDIDATES_LIST_SELECT)
    .eq("id", id)
    .is("archived_at", null)
    .maybeSingle();

  if (error) {
    console.error("getCandidateForDetail failed:", error);
    throw new Error("Could not load this candidate.");
  }
  if (!data) return null;

  const row = data as unknown as CandidateListRow;
  const candidate = mapListRowToCandidate(row);

  const resolution = await resolveCurrentProfile();
  const documentsAccess = resolveCandidateDocumentsAccess({
    role: resolution.kind === "active" ? resolution.profile.role : null,
    profileId: resolution.kind === "active" ? resolution.profile.id : null,
    candidateOwnerId: row.owner_id,
  });

  const [applications, notes, documents] = await Promise.all([
    getApplicationHistory(candidate.id, candidate.name),
    getCandidateNotes(candidate.id),
    getCandidateDocuments(candidate.id, documentsAccess),
  ]);

  // A minimal, honest activity feed derived only from real fields already
  // fetched here — not the system-wide audit_events/activity_events tables,
  // which aren't generated by any application code path yet (deliberately
  // deferred, see supabase/migrations/20260922120305_audit_activity.sql).
  const activity = [
    {
      id: `${candidate.id}-registered`,
      description: "Candidate registered with Complex Recruitment",
      timestamp: formatFullDate(candidate.registeredAt),
    },
    ...notes.map((note) => ({
      id: `${note.id}-activity`,
      description: `${note.author} added an internal note`,
      timestamp: note.timestamp,
    })),
  ];

  return {
    candidate,
    ownerId: row.owner_id,
    registeredLabel: formatFullDate(candidate.registeredAt),
    applications,
    documents,
    documentsAccess,
    notes,
    activity,
  };
}

export async function updateCandidateAvailabilityAndOwner(
  id: string,
  availabilityUi: Candidate["availability"],
  /** undefined keeps the current owner (Phase 5D: non-administrators never change it here). */
  ownerId: string | null | undefined,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();

  // .select("id") is what makes the outcome observable: an UPDATE that RLS
  // filters out (a Viewer, or a Recruiter on someone else's candidate) raises
  // no error and matches zero rows. A save is reported only when exactly this
  // candidate was updated — see ./update-result.ts.
  const { data, error } = await supabase
    .from("candidates")
    .update({
      availability: availabilityToDb[availabilityUi],
      ...(ownerId === undefined ? {} : { owner_id: ownerId }),
    })
    .eq("id", id)
    .is("archived_at", null)
    .select("id");

  if (error) {
    // Only the code is logged: never the raw error object or any row data.
    console.error("updateCandidateAvailabilityAndOwner failed:", error.code);
  }
  return interpretCandidateUpdate(error, data);
}

export async function addCandidateNote(
  candidateId: string,
  body: string,
  authorId: string,
  authorDisplayName: string,
): Promise<{ ok: true; note: NoteRecord } | { ok: false; error: string }> {
  const trimmed = body.trim();
  if (!trimmed) {
    return { ok: false, error: "Note text is required." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("candidate_notes")
    .insert({ candidate_id: candidateId, author_id: authorId, body: trimmed })
    .select("id, created_at")
    .single();

  if (error) {
    console.error("addCandidateNote failed:", error.code);
    if (error.code === "42501") {
      return { ok: false, error: "You can only add notes to candidates you own or that are unassigned." };
    }
    return { ok: false, error: "Could not save the note. Please try again." };
  }

  return {
    ok: true,
    note: {
      id: data.id,
      author: authorDisplayName,
      timestamp: formatLastActivity(data.created_at),
      text: trimmed,
    },
  };
}

export interface CreateCandidateInput {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  sectorId: string;
  ownerId: string;
  availability: Candidate["availability"];
}

/**
 * The minimal, least-intrusive Candidate creation path this task needs for
 * real E2E testing — there is no approved Add Candidate editor yet. The
 * public registration/application workflow (via submit_public_application,
 * already implemented in the database) will be the real creation path once
 * the public website and Applications are wired up.
 *
 * Phase 5C: staff-created candidates carry `created_by`, stamped by the database from the session (never
 * from this payload), so this takes no caller-id parameter; candidates created by the public website keep
 * it null. The Server Action wrapper still re-verifies the caller via requireActiveProfile().
 */
export async function createCandidate(
  input: CreateCandidateInput,
): Promise<CreateCandidateResult> {
  const fullName = input.fullName.trim();
  if (!fullName) {
    return { ok: false, error: "Full name is required." };
  }

  const supabase = await createClient();
  const row = {
    full_name: fullName,
    email: input.email.trim() || null,
    phone: input.phone.trim() || null,
    location: input.location.trim() || null,
    primary_sector_id: input.sectorId || null,
    owner_id: input.ownerId || null,
    availability: availabilityToDb[input.availability],
    registration_source: "Complex Admin (internal)",
  } as Database["public"]["Tables"]["candidates"]["Insert"];

  const { data, error } = await supabase
    .from("candidates")
    .insert(row)
    .select("id, reference")
    .single();

  if (error) {
    console.error("createCandidate failed:", error);
    if (error.code === "23505") {
      return { ok: false, error: "A candidate with this email already exists." };
    }
    const rule = assignmentRuleMessage(error);
    if (rule) return { ok: false, error: rule };
    if (error.code === "42501") {
      // A Recruiter may leave a new candidate unassigned or assign it to themselves only.
      return { ok: false, error: "You can leave a new candidate unassigned or assign it to yourself only." };
    }
    return { ok: false, error: "Could not create the candidate. Please try again." };
  }

  return { ok: true, id: data.id, reference: data.reference };
}

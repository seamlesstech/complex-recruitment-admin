import "server-only";
import { assignmentRuleMessage } from "@/lib/team/assignment-errors";
import { isViewerSession } from "@/lib/auth/viewer-access";
import { viewerCount, viewerOwner, viewerRows } from "@/lib/viewer/projection";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";
import type { ActivityItem, NoteRecord } from "@/lib/domain/detail";
import type { Enquiry, EnquiryStatus } from "@/lib/domain/types";
import { availabilityFromDb } from "@/lib/candidates/enums";
import { staffRequestStatusFromDb } from "@/lib/staff-requests/enums";
import { formatDateTime, UUID_PATTERN } from "@/lib/format";
import { enquiryStatusFromDb, enquiryStatusToDb, enquiryTypeFromDb } from "./enums";
import { parseTrainingDetails } from "./training-details";
import type {
  AddEnquiryNoteResult,
  EnquiryDetailData,
  EnquiryMutationResult,
  EnquiryRelatedRecord,
} from "./types";

/**
 * Same reusable pattern as jobs/, candidates/, applications/ and
 * staff-requests/:
 *   - "server-only", plain async functions, no repository framework.
 *   - Reads/writes run under the caller's own session via createClient();
 *     RLS is the authorization boundary (no service-role key anywhere).
 *   - Employer / Owner / conversion targets are resolved relationally in
 *     one PostgREST select; column types come from the generated Database
 *     types.
 *
 * Company: an inbound enquiry may only carry the raw company_free_text.
 * The matched Employer's name is shown when employer_id resolves, else the
 * free text — viewing an Enquiry never creates or matches an Employer.
 *
 * Unread: the schema's read state is `enquiries.read_at` ("unread" =
 * `read_at IS NULL`; there is no `unread` column). Opening an Enquiry does
 * not set read_at — same decision and reasoning as Applications (no
 * mutation-during-render, no brittle client effect) until a deliberate
 * read-state workflow exists.
 *
 * Conversion: status "converted" and its target are only ever written
 * together by the database's convert_enquiry() function. The generic
 * status/owner update below never writes "converted" and never moves a
 * converted enquiry off it; the enquiries CHECK constraints are the hard
 * backstop either way.
 */

const ENQUIRIES_LIST_SELECT = `
  id,
  reference,
  contact_name,
  company_free_text,
  email,
  phone,
  type,
  subject,
  message,
  source,
  status,
  received_at,
  read_at,
  employer:employers!employer_id(name),
  owner:profiles!owner_id(display_name)
` as const;

/** Column types come from the generated Row; only the embeds are spelled out. */
type ListRowShape = Pick<
  Database["public"]["Tables"]["enquiries"]["Row"],
  | "id"
  | "reference"
  | "contact_name"
  | "company_free_text"
  | "email"
  | "phone"
  | "type"
  | "subject"
  | "message"
  | "source"
  | "status"
  | "received_at"
  | "read_at"
> & {
  employer: { name: string } | null;
  owner: { display_name: string } | null;
};

function mapRowToEnquiry(row: ListRowShape): Enquiry {
  return {
    id: row.id,
    reference: row.reference,
    contactName: row.contact_name,
    company: row.employer?.name ?? row.company_free_text ?? null,
    email: row.email ?? "",
    phone: row.phone ?? "",
    type: enquiryTypeFromDb[row.type],
    subject: row.subject ?? "(No subject)",
    message: row.message,
    source: row.source ?? "Not recorded",
    owner: row.owner?.display_name ?? null,
    status: enquiryStatusFromDb[row.status],
    receivedAt: formatDateTime(row.received_at),
    unread: row.read_at === null,
  };
}

/**
 * Non-archived Enquiries, newest first. archived_at is filtered explicitly
 * (admin-tier roles may SELECT archived rows under RLS). Converted/Closed
 * are lifecycle outcomes, not archival, and are included. Filtering/search
 * runs client-side over this result — the same accepted MVP trade-off as
 * the other domains.
 */
export async function getEnquiries(): Promise<Enquiry[]> {
  if (await isViewerSession()) return getEnquiriesForViewer();
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("enquiries")
    .select(ENQUIRIES_LIST_SELECT)
    .is("archived_at", null)
    .order("received_at", { ascending: false })
    .order("id", { ascending: false });

  if (error) {
    console.error("getEnquiries failed:", error);
    throw new Error("Could not load enquiries.");
  }

  return data.map(mapRowToEnquiry);
}

/**
 * Phase 5C: what a Viewer may see of an enquiry. `viewer_enquiries` carries the reference, type, status,
 * source, received date and whether it is assigned (not to whom), and no contact, subject, company text or
 * message. The reference stands in for the contact name. No fallback to the base table.
 */
async function getEnquiriesForViewer(): Promise<Enquiry[]> {
  const supabase = await createClient();
  const result = await supabase
    .from("viewer_enquiries")
    .select("id, reference, type, status, source, received_at, assigned")
    .order("received_at", { ascending: false })
    .order("id", { ascending: false });

  return viewerRows(result, "getEnquiriesForViewer").map((row) => ({
    id: row.id as string,
    reference: row.reference as string,
    contactName: `Enquiry ${row.reference}`,
    company: null,
    email: "",
    phone: "",
    type: enquiryTypeFromDb[row.type as keyof typeof enquiryTypeFromDb],
    subject: "Details restricted for your role",
    message: "",
    source: row.source ?? "Not recorded",
    owner: viewerOwner(row.assigned),
    status: enquiryStatusFromDb[row.status as keyof typeof enquiryStatusFromDb],
    receivedAt: formatDateTime(row.received_at as string),
    unread: false,
  }));
}

/** Dashboard attention: non-archived Enquiries still at status = new. */
export async function getNewEnquiryCount(): Promise<number> {
  const supabase = await createClient();
  if (await isViewerSession()) {
    return viewerCount(
      await supabase.from("viewer_enquiries").select("id", { count: "exact", head: true }).eq("status", "new"),
      "getNewEnquiryCount (viewer)",
    );
  }
  const { count, error } = await supabase
    .from("enquiries")
    .select("id", { count: "exact", head: true })
    .eq("status", "new")
    .is("archived_at", null);

  if (error) {
    console.error("getNewEnquiryCount failed:", error);
    throw new Error("Could not load enquiry count.");
  }
  return count ?? 0;
}

async function getEnquiryNotes(enquiryId: string): Promise<NoteRecord[]> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("enquiry_notes")
    .select("id, body, created_at, author:profiles!author_id(display_name)")
    .eq("enquiry_id", enquiryId)
    .is("deleted_at", null)
    .order("created_at", { ascending: true });

  if (error) {
    console.error("getEnquiryNotes failed:", error);
    throw new Error("Could not load notes.");
  }

  return data.map((row) => ({
    id: row.id,
    author: row.author?.display_name ?? "Unknown",
    timestamp: formatDateTime(row.created_at),
    text: row.body,
  }));
}

/**
 * Real activity_events for this Enquiry only. Nothing generates these rows
 * yet, so this is normally empty — shown honestly, never synthesised.
 */
async function getEnquiryActivity(enquiryId: string): Promise<ActivityItem[]> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("activity_events")
    .select("id, verb, detail, occurred_at, actor:profiles!actor_profile_id(display_name)")
    .eq("entity_type", "enquiry")
    .eq("entity_id", enquiryId)
    .order("occurred_at", { ascending: true });

  if (error) {
    console.error("getEnquiryActivity failed:", error);
    throw new Error("Could not load activity.");
  }

  return data.map((row) => {
    const action = row.detail ?? row.verb.replace(/_/g, " ");
    return {
      id: String(row.id),
      description: row.actor ? `${row.actor.display_name} ${action}` : action,
      timestamp: formatDateTime(row.occurred_at),
    };
  });
}

type DetailRowShape = ListRowShape & {
  owner_id: string | null;
  details?: unknown;
  converted_candidate: { id: string; reference: string; full_name: string; availability: Database["public"]["Enums"]["candidate_availability"] } | null;
  converted_staff_request: {
    id: string;
    reference: string;
    requirement_title: string;
    quantity_required: number;
    status: Database["public"]["Enums"]["staff_request_status"];
    employer: { name: string } | null;
  } | null;
};

/**
 * Returns null when the id isn't a UUID (e.g. an old mock `enq-…` link from
 * the still-mock Activity/Notifications feeds), the row doesn't exist, is
 * archived, or RLS denies it.
 */
export async function getEnquiryForDetail(id: string): Promise<EnquiryDetailData | null> {
  if (!UUID_PATTERN.test(id)) return null;

  const supabase = await createClient();

  // `details` (structured training answers) exists only once migration 20261212120100 is applied. Admin is deployed
  // after that migration, but if the order were ever wrong the page must still open, so a missing column
  // (undefined_column, 42703) falls back to the same query without it.
  const detailSelect = (withDetails: boolean) => `
      id, reference, contact_name, company_free_text, email, phone, type, subject,
      message, source, status, received_at, read_at, owner_id${withDetails ? ", details" : ""},
      employer:employers!employer_id(name),
      owner:profiles!owner_id(display_name),
      converted_candidate:candidates!converted_candidate_id(id, reference, full_name, availability),
      converted_staff_request:staff_requests!converted_staff_request_id(
        id, reference, requirement_title, quantity_required, status,
        employer:employers!employer_id(name)
      )
    `;
  const run = (withDetails: boolean) =>
    supabase.from("enquiries").select(detailSelect(withDetails)).eq("id", id).is("archived_at", null).maybeSingle();

  let result = await run(true);
  if (result.error?.code === "42703") result = await run(false);
  const { data: rawRow, error } = result;
  // The select text is built at run time, so PostgREST's typed parser cannot infer the row: narrow it once, here.
  const row = rawRow as unknown as DetailRowShape | null;

  if (error) {
    console.error("getEnquiryForDetail failed:", error);
    throw new Error("Could not load this enquiry.");
  }
  if (!row) return null;

  const [notes, activity] = await Promise.all([
    getEnquiryNotes(row.id),
    getEnquiryActivity(row.id),
  ]);

  // At most one target can be set (DB CHECK). A target hidden by RLS (e.g.
  // an archived record for a non-admin) resolves to null and is shown as
  // "no related record" rather than a broken link.
  let relatedRecord: EnquiryRelatedRecord = null;
  if (row.converted_staff_request) {
    const target = row.converted_staff_request;
    relatedRecord = {
      type: "staff-request",
      request: {
        id: target.id,
        reference: target.reference,
        client: target.employer?.name ?? "—",
        requirementTitle: target.requirement_title,
        quantityRequired: target.quantity_required,
        status: staffRequestStatusFromDb[target.status],
      },
    };
  } else if (row.converted_candidate) {
    const target = row.converted_candidate;
    relatedRecord = {
      type: "candidate",
      candidate: {
        id: target.id,
        reference: target.reference,
        name: target.full_name,
        availability: availabilityFromDb[target.availability],
      },
    };
  }

  return {
    enquiry: mapRowToEnquiry(row),
    ownerId: row.owner_id,
    relatedRecord,
    training: parseTrainingDetails(row.details ?? null),
    notes,
    activity,
  };
}

// Postgres error codes surfaced by PostgREST for the failure modes we map.
const PG_FOREIGN_KEY_VIOLATION = "23503";
const PG_CHECK_VIOLATION = "23514";
const PG_INSUFFICIENT_PRIVILEGE = "42501";

/**
 * Generic rail save. Two shapes, so conversion integrity never depends on
 * the browser:
 *   - status "Converted" (the enquiry is already converted, so the rail
 *     shows it locked): only owner_id is written, and only if the stored
 *     row really is converted — a not-yet-converted enquiry can't be
 *     flipped to Converted here.
 *   - any other status: written together with owner_id, but only on a row
 *     that is NOT converted — a converted enquiry can't be moved off it.
 * Zero matched rows is reported as an error, never as a save.
 */
export async function updateEnquiryStatusAndOwner(
  id: string,
  status: EnquiryStatus,
  /** undefined keeps the current owner. */
  ownerId: string | null | undefined,
): Promise<EnquiryMutationResult> {
  const ownerChange = ownerId === undefined ? {} : { owner_id: ownerId };
  // A converted enquiry's only editable field is its owner. Without an owner change there is nothing to
  // write, and reporting "saved" for an empty update would be untrue.
  if (status === "Converted" && ownerId === undefined) {
    return { ok: false, error: "There are no changes to save on a converted enquiry." };
  }
  const supabase = await createClient();
  const converted = enquiryStatusToDb.Converted;

  const query =
    status === "Converted"
      ? supabase
          .from("enquiries")
          .update(ownerChange)
          .eq("id", id)
          .eq("status", converted)
      : supabase
          .from("enquiries")
          .update({ status: enquiryStatusToDb[status], ...ownerChange })
          .eq("id", id)
          .neq("status", converted);

  const { data, error } = await query.is("archived_at", null).select("id");

  if (error) {
    console.error("updateEnquiryStatusAndOwner failed:", error.code);
    const rule = assignmentRuleMessage(error);
    if (rule) return { ok: false, error: rule };
    if (error.code === PG_FOREIGN_KEY_VIOLATION) {
      return { ok: false, error: "The selected owner could not be found." };
    }
    if (error.code === PG_CHECK_VIOLATION) {
      return { ok: false, error: "That status change isn't allowed for this enquiry." };
    }
    if (error.code === PG_INSUFFICIENT_PRIVILEGE) {
      return {
        ok: false,
        error: "You can claim an unassigned enquiry or release your own, but not take another recruiter's or assign one to someone else.",
      };
    }
    return { ok: false, error: "Could not save changes. Please try again." };
  }

  if (data.length === 0) {
    return {
      ok: false,
      error:
        status === "Converted"
          ? "An enquiry can only be marked Converted through a conversion."
          : "This enquiry couldn't be updated — it may have been converted, or you don't have permission.",
    };
  }
  return { ok: true };
}

export async function addEnquiryNote(
  enquiryId: string,
  body: string,
  authorId: string,
  authorDisplayName: string,
): Promise<AddEnquiryNoteResult> {
  const trimmed = body.trim();
  if (!trimmed) {
    return { ok: false, error: "Note text is required." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("enquiry_notes")
    .insert({ enquiry_id: enquiryId, author_id: authorId, body: trimmed })
    .select("id, created_at")
    .single();

  if (error) {
    console.error("addEnquiryNote failed:", error);
    if (error.code === PG_INSUFFICIENT_PRIVILEGE) {
      return { ok: false, error: "You can only add notes to enquiries you own or that are unassigned." };
    }
    if (error.code === PG_FOREIGN_KEY_VIOLATION) {
      return { ok: false, error: "This enquiry no longer exists." };
    }
    return { ok: false, error: "Could not save the note. Please try again." };
  }

  return {
    ok: true,
    note: {
      id: data.id,
      author: authorDisplayName,
      timestamp: formatDateTime(data.created_at),
      text: trimmed,
    },
  };
}

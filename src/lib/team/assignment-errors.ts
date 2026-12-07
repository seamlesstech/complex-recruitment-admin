/**
 * Phase 5B: friendly wording for the database's assignment rules (see
 * supabase/migrations/20261202130000_candidate_document_access_control.sql). Pure and free of
 * server-only imports so it is unit-testable. Messages are deliberately generic: raw database
 * errors and rule names are never shown to the user.
 */
export interface PgErrorLike {
  code?: string | null;
  message?: string | null;
}

export const OWNER_NOT_ELIGIBLE_MESSAGE =
  "Records can only be assigned to an active Super Admin, Manager or Recruiter.";
export const CLAIM_INELIGIBLE_MESSAGE =
  "This application belongs to a candidate assigned to another recruiter. Ask that recruiter or an administrator to assign it.";

export const JOB_PUBLISH_REQUIRES_OWNER_MESSAGE =
  "Assign this vacancy to yourself before publishing it. Only its owner, a Manager or a Super Admin can publish it.";
export const INVALID_JOB_TRANSITION_MESSAGE =
  "That status change isn't allowed for this vacancy. A vacancy moves from Draft to Open, from Open to Closed, and from Closed back to Open.";
export const ENQUIRY_CONVERSION_PROTECTED_MESSAGE =
  "An enquiry's converted state can't be changed from here.";
export const ARCHIVE_ADMIN_ONLY_MESSAGE =
  "Only a Manager or Super Admin can archive or restore records.";
export const RECORD_NOT_AVAILABLE_MESSAGE =
  "This record is no longer available to you. It may have been assigned to someone else, so refresh and try again.";
export const NOT_PERMITTED_MESSAGE =
  "You don't have permission to make this change.";

/**
 * Returns a user-facing message for a known assignment, ownership or lifecycle rule, or null when the
 * error is not one. Covers the Phase 5B assignment rules and the Phase 5C rules for jobs, enquiries and
 * staff requests. Raw database errors and rule names are never shown.
 */
export function assignmentRuleMessage(error: PgErrorLike | null | undefined): string | null {
  if (!error) return null;
  const message = error.message ?? "";
  if (error.code === "23514" && message.includes("owner_not_eligible")) return OWNER_NOT_ELIGIBLE_MESSAGE;
  if (error.code === "42501" && message.includes("application_claim_ineligible")) return CLAIM_INELIGIBLE_MESSAGE;
  if (error.code === "42501" && message.includes("job_publish_requires_owner")) return JOB_PUBLISH_REQUIRES_OWNER_MESSAGE;
  if (error.code === "23514" && message.includes("invalid_job_status_transition")) return INVALID_JOB_TRANSITION_MESSAGE;
  if (error.code === "23514" && message.includes("enquiry_conversion_protected")) return ENQUIRY_CONVERSION_PROTECTED_MESSAGE;
  if (error.code === "42501" && message.includes("archive_admin_only")) return ARCHIVE_ADMIN_ONLY_MESSAGE;
  return null;
}

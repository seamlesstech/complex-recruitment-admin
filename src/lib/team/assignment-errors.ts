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

/** Returns a user-facing message for a known assignment rule, or null when the error is not one. */
export function assignmentRuleMessage(error: PgErrorLike | null | undefined): string | null {
  if (!error) return null;
  const message = error.message ?? "";
  if (error.code === "23514" && message.includes("owner_not_eligible")) return OWNER_NOT_ELIGIBLE_MESSAGE;
  if (error.code === "42501" && message.includes("application_claim_ineligible")) return CLAIM_INELIGIBLE_MESSAGE;
  return null;
}

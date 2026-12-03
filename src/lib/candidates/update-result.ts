import { UUID_PATTERN } from "../format.ts";
import { availabilityToDb } from "./enums.ts";
import { assignmentRuleMessage } from "../team/assignment-errors.ts";

/**
 * Pure helpers behind updateCandidateAvailabilityAndOwner (Phase 5A, F-9).
 *
 * Why this exists: PostgREST reports an UPDATE that Row Level Security filters
 * out as a *success with zero rows*, not as an error. Treating "no error" as
 * "saved" therefore told a Viewer (or a Recruiter editing someone else's
 * candidate) that a change had been saved when nothing had changed. A save is
 * only reported once the statement is proven to have matched exactly the row
 * that was asked for — the same rule the Applications, Staff Requests and
 * Enquiries mutations already follow.
 *
 * Kept free of server-only imports so it can be unit-tested directly.
 */

export type CandidateUpdateOutcome = { ok: true } | { ok: false; error: string };

// Postgres error codes surfaced by PostgREST for the failure modes we map.
const PG_FOREIGN_KEY_VIOLATION = "23503";
const PG_INSUFFICIENT_PRIVILEGE = "42501";

export const CANDIDATE_NOT_FOUND = "This candidate could not be found.";
export const CANDIDATE_DENIED_OR_MISSING =
  "You don't have permission to update this candidate, or it no longer exists.";

/** Boundary validation: a Server Action argument is untrusted input. */
export function validateCandidateUpdateInput(
  candidateId: unknown,
  availability: unknown,
  ownerId: unknown,
): CandidateUpdateOutcome {
  if (typeof candidateId !== "string" || !UUID_PATTERN.test(candidateId)) {
    return { ok: false, error: CANDIDATE_NOT_FOUND };
  }
  if (typeof availability !== "string" || !Object.hasOwn(availabilityToDb, availability)) {
    return { ok: false, error: "Please choose a valid availability." };
  }
  if (ownerId !== null && (typeof ownerId !== "string" || !UUID_PATTERN.test(ownerId))) {
    return { ok: false, error: "The selected owner could not be found." };
  }
  return { ok: true };
}

/**
 * Turns the result of `.update(...).select("id")` into the user-facing
 * outcome. Messages are deliberately generic: raw database errors and policy
 * names are never surfaced.
 */
export function interpretCandidateUpdate(
  error: { code?: string | null } | null | undefined,
  rows: readonly unknown[] | null | undefined,
): CandidateUpdateOutcome {
  if (error) {
    const rule = assignmentRuleMessage(error as { code?: string | null; message?: string | null });
    if (rule) return { ok: false, error: rule };
    if (error.code === PG_FOREIGN_KEY_VIOLATION) {
      return { ok: false, error: "The selected owner could not be found." };
    }
    if (error.code === PG_INSUFFICIENT_PRIVILEGE) {
      return { ok: false, error: "You don't have permission to update this candidate." };
    }
    return { ok: false, error: "Could not save changes. Please try again." };
  }

  // RLS-filtered (or archived / deleted) rows match nothing and raise no error.
  if (!rows || rows.length !== 1) {
    return { ok: false, error: CANDIDATE_DENIED_OR_MISSING };
  }
  return { ok: true };
}

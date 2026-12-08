import type { OwnedModule } from "../permissions/staff.ts";
import { recordNoun } from "../permissions/staff.ts";
import { assignmentRuleMessage, NOT_PERMITTED_MESSAGE, type PgErrorLike } from "../team/assignment-errors.ts";

/**
 * Phase 5D: "Assign to me" and "Release".
 *
 * Both are compare-and-set updates: a claim only matches a row whose owner is still NULL, a release only
 * a row the caller still owns. Two people claiming the same record therefore cannot both succeed (the
 * second update re-checks the row after the first commits and matches nothing), and a claim on a record
 * that changed hands since the page was rendered never overwrites the new owner.
 *
 * Zero matched rows is not an error from PostgREST, so the action re-reads the owner afterwards and this
 * module turns the three facts (error, matched rows, owner now) into an honest outcome. Success is only
 * ever reported for a change the database confirmed (or a state that already is the requested one).
 * Pure and free of server-only imports so it is unit-testable.
 */

export const OWNED_MODULE_TABLES: Record<OwnedModule, "jobs" | "candidates" | "applications" | "staff_requests" | "enquiries"> = {
  jobs: "jobs",
  candidates: "candidates",
  applications: "applications",
  "staff-requests": "staff_requests",
  enquiries: "enquiries",
};

export function isOwnedModule(value: unknown): value is OwnedModule {
  return typeof value === "string" && Object.hasOwn(OWNED_MODULE_TABLES, value);
}

export type OwnershipResult =
  | { ok: true }
  /** `stale`: the record changed under the user; the screen should reload the authoritative data. */
  | { ok: false; error: string; stale: boolean };

/** The record's owner after a zero-row update, or null when the caller can no longer see the record. */
export type OwnerAfter = { ownerId: string | null } | null;

function fail(error: string, stale = false): OwnershipResult {
  return { ok: false, error, stale };
}

function errorOutcome(error: PgErrorLike, noun: string, verb: "assign" | "release"): OwnershipResult {
  const rule = assignmentRuleMessage(error);
  if (rule) return fail(rule, true);
  if (error.code === "42501") return fail(NOT_PERMITTED_MESSAGE);
  return fail(`Could not ${verb} this ${noun}. Please try again.`);
}

export function interpretClaim(
  module: OwnedModule,
  me: string,
  error: PgErrorLike | null | undefined,
  matchedRows: number,
  after: OwnerAfter,
): OwnershipResult {
  const noun = recordNoun(module);
  if (error) return errorOutcome(error, noun, "assign");
  if (matchedRows === 1) return { ok: true };
  if (!after) return fail(`This ${noun} is no longer available.`, true);
  // A repeated click, or a second tab: it is already theirs, which is what they asked for.
  if (after.ownerId === me) return { ok: true };
  if (after.ownerId !== null) {
    return fail(`This ${noun} has just been assigned to someone else. The page has been refreshed.`, true);
  }
  // Still unassigned but nothing matched: row-level security refused the change.
  return fail(NOT_PERMITTED_MESSAGE);
}

export function interpretRelease(
  module: OwnedModule,
  me: string,
  error: PgErrorLike | null | undefined,
  matchedRows: number,
  after: OwnerAfter,
): OwnershipResult {
  const noun = recordNoun(module);
  if (error) return errorOutcome(error, noun, "release");
  if (matchedRows === 1) return { ok: true };
  if (!after) return fail(`This ${noun} is no longer available.`, true);
  if (after.ownerId === null) return { ok: true };
  if (after.ownerId !== me) {
    return fail(`This ${noun} is now assigned to someone else. The page has been refreshed.`, true);
  }
  return fail(NOT_PERMITTED_MESSAGE);
}

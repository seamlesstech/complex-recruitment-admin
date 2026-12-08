/**
 * Phase 5D: one row of the "Your work" / "Work allocation" panel. Real head counts read with the caller's
 * own session; administrators and Recruiters can read every non-archived record, so `total` is the
 * organisation-wide figure for both.
 */
export interface WorkRow {
  module: "jobs" | "candidates" | "applications" | "staff-requests" | "enquiries";
  label: string;
  href: string;
  /** What "open" means for this module, in plain words (candidates have no closed status). */
  scope: string;
  /** Open records assigned to the current user. */
  mine: number;
  /** Open records nobody owns yet. */
  unassigned: number;
  /** All open records across the organisation, whoever owns them. */
  total: number;
}

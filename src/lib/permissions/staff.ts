import type { ProfileRole } from "../auth/roles.ts";

/**
 * Phase 5D: what the Admin interface OFFERS each staff member.
 *
 * This is presentation only. The database (row-level security, column grants and the Phase 5A/5B/5C
 * triggers) and the server actions decide what actually happens; nothing here grants, widens or replaces
 * that. It exists so screens stop rendering controls the database would only reject, and so every screen
 * asks the same questions in the same way instead of comparing role strings in JSX.
 *
 * Every function fails safe: an unknown, missing or non-operational role gets the most restricted answer.
 * The rules mirror the database:
 *   - jobs/candidates/applications/staff_requests/enquiries UPDATE policies: administrators, or a Recruiter
 *     on a record that is theirs or unassigned; a Recruiter may only set the owner to themselves or nobody;
 *   - guard_application_ownership_identity (5B): a Recruiter claims an application only while its candidate
 *     is unassigned or theirs;
 *   - guard_job_rules (5C): an open, published vacancy needs an owner, and only its owner or an
 *     administrator may publish it;
 *   - recruiter_may_manage_record (5C): Recruiter note access follows the same eligibility;
 *   - Viewers read the five safe views only and no notes, documents, activity or colleagues.
 *
 * Pure and free of server-only imports so it is unit-testable (tests/phase5d-app.test.mjs).
 */

export interface StaffContext {
  id: string;
  role: ProfileRole;
}

export type OwnedModule = "jobs" | "candidates" | "applications" | "staff-requests" | "enquiries";

export const OWNED_MODULE_KEYS: readonly OwnedModule[] = [
  "jobs",
  "candidates",
  "applications",
  "staff-requests",
  "enquiries",
];

type MaybeRole = ProfileRole | null | undefined;

/** Super Admin or Admin / Manager: team-wide operational authority. */
export function isAdministrator(role: MaybeRole): boolean {
  return role === "super_admin" || role === "admin_manager";
}

/** A role that works recruitment records (everyone except a Viewer). */
export function isOperationalRole(role: MaybeRole): boolean {
  return isAdministrator(role) || role === "recruiter";
}

// ---------------------------------------------------------------------------------------------------
// Navigation and areas
// ---------------------------------------------------------------------------------------------------

export type AdminArea =
  | "dashboard"
  | "jobs"
  | "applications"
  | "candidates"
  | "staff-requests"
  | "enquiries"
  | "activity"
  | "notifications"
  | "team"
  | "settings";

/** A Viewer's oversight areas: the five safe projections, team totals and their own settings. */
const VIEWER_AREAS: ReadonlySet<AdminArea> = new Set<AdminArea>([
  "dashboard",
  "jobs",
  "applications",
  "candidates",
  "staff-requests",
  "enquiries",
  "team",
  "settings",
]);

/**
 * Whether a navigation entry is shown and a page renders its content. Hiding an entry is never the
 * protection on its own: pages call this too, and the database filters the data regardless.
 */
export function canAccessArea(role: MaybeRole, area: AdminArea): boolean {
  if (!role) return false;
  if (isOperationalRole(role)) return true;
  if (role === "viewer") return VIEWER_AREAS.has(area);
  return false;
}

// ---------------------------------------------------------------------------------------------------
// Creating records and the Team page
// ---------------------------------------------------------------------------------------------------

/** New vacancies and candidates: administrators and Recruiters (insert policies), never a Viewer. */
export function canCreateRecord(role: MaybeRole): boolean {
  return isOperationalRole(role);
}

/** Inviting and resending invitations is a Super Admin workflow (server actions enforce it). */
export function canInviteStaff(role: MaybeRole): boolean {
  return role === "super_admin";
}

export type TeamView =
  /** Every account, including Invited and Disabled, with workload. */
  | "full"
  /** Active colleagues and yourself, with workload (team_directory for a Recruiter). */
  | "colleagues"
  /** Aggregate totals and your own account only. */
  | "summary";

export function teamViewFor(role: MaybeRole): TeamView {
  if (isAdministrator(role)) return "full";
  if (role === "recruiter") return "colleagues";
  return "summary";
}

/**
 * Who a creation form may offer as the owner. Administrators assign anyone eligible; a Recruiter creates
 * records for themselves or leaves them unassigned (the insert policies); anyone else gets nothing.
 */
export function ownerChoicesFor<T extends { id: string }>(ctx: StaffContext | null | undefined, options: T[]): T[] {
  if (!ctx) return [];
  if (isAdministrator(ctx.role)) return options;
  if (ctx.role === "recruiter") return options.filter((option) => option.id === ctx.id);
  return [];
}

/**
 * Whether list rows link to a record's detail page. A Viewer has no detail pages (they render a restricted
 * state on the server), so their lists are plain, non-interactive tables.
 */
export function canOpenRecordDetail(role: MaybeRole): boolean {
  return isOperationalRole(role);
}

/** Publishing a vacancy needs legitimate ownership: an administrator, or the vacancy's own Recruiter. */
export function canPublishVacancy(ctx: StaffContext | null | undefined, ownerId: string | null): boolean {
  if (!ctx) return false;
  if (isAdministrator(ctx.role)) return true;
  return ctx.role === "recruiter" && ownerId === ctx.id;
}

// ---------------------------------------------------------------------------------------------------
// Records: ownership, editing and notes
// ---------------------------------------------------------------------------------------------------

export type RecordAccessState =
  /** Super Admin or Manager: edits and (re)assigns. */
  | "administrator"
  /** The Recruiter the record is assigned to. */
  | "owner"
  /** Unassigned and this Recruiter may take it. */
  | "claimable"
  /** Unassigned application whose candidate is assigned to another Recruiter (Phase 5B claim rule). */
  | "claim-blocked"
  /** Assigned to someone else. */
  | "assigned-elsewhere"
  /** Viewer, missing or unknown role. */
  | "no-access";

export interface RecordAccessInput {
  ownerId: string | null;
  /** Applications only: the owner of the application's candidate. */
  candidateOwnerId?: string | null;
  /** Jobs only: open and published on the website (such a vacancy must keep an owner). */
  liveVacancy?: boolean;
}

export interface RecordAccess {
  state: RecordAccessState;
  /** May change the record's working fields (status, availability, urgency, vacancy content). */
  canEdit: boolean;
  /** May pick any eligible owner, including another staff member (administrators). */
  canReassign: boolean;
  /** "Assign to me". */
  canClaim: boolean;
  /** Give an owned record back to the unassigned queue. */
  canRelease: boolean;
  /** Why an owned record cannot be released right now, if that is the case. */
  releaseBlockedReason: string | null;
  /** Internal notes: shown in full, or replaced by a restricted explanation (never a count). */
  notes: "full" | "restricted";
  canAddNote: boolean;
  /** A short sentence explaining a read-only or restricted state, or null when there is nothing to explain. */
  explanation: string | null;
}

export const NOTES_RESTRICTED_MESSAGE =
  "Internal notes on this record are shared with its assigned recruiter and administrators.";

export const LIVE_VACANCY_RELEASE_MESSAGE =
  "A published vacancy must keep an owner. Close it, or ask a Manager to reassign it, before releasing it.";

const NO_ACCESS: RecordAccess = {
  state: "no-access",
  canEdit: false,
  canReassign: false,
  canClaim: false,
  canRelease: false,
  releaseBlockedReason: null,
  notes: "restricted",
  canAddNote: false,
  explanation: "Your role has read-only oversight of this area.",
};

const NOUN: Record<OwnedModule, string> = {
  jobs: "vacancy",
  candidates: "candidate",
  applications: "application",
  "staff-requests": "staff request",
  enquiries: "enquiry",
};

export function recordNoun(module: OwnedModule): string {
  return NOUN[module];
}

export function resolveRecordAccess(
  ctx: StaffContext | null | undefined,
  module: OwnedModule,
  input: RecordAccessInput,
): RecordAccess {
  if (!ctx || !ctx.id || !isOperationalRole(ctx.role)) return NO_ACCESS;
  const noun = NOUN[module];

  if (isAdministrator(ctx.role)) {
    return {
      state: "administrator",
      canEdit: true,
      canReassign: true,
      canClaim: false,
      canRelease: false,
      releaseBlockedReason: null,
      notes: "full",
      canAddNote: true,
      explanation: null,
    };
  }

  // Recruiter.
  if (input.ownerId === ctx.id) {
    const blocked = module === "jobs" && input.liveVacancy === true;
    return {
      state: "owner",
      canEdit: true,
      canReassign: false,
      canClaim: false,
      canRelease: !blocked,
      releaseBlockedReason: blocked ? LIVE_VACANCY_RELEASE_MESSAGE : null,
      notes: "full",
      canAddNote: true,
      explanation: null,
    };
  }

  if (input.ownerId === null) {
    const candidateOwner = input.candidateOwnerId ?? null;
    if (module === "applications" && candidateOwner !== null && candidateOwner !== ctx.id) {
      return {
        ...NO_ACCESS,
        state: "claim-blocked",
        explanation:
          "This application's candidate is assigned to another recruiter, so only that recruiter or an administrator can take it.",
      };
    }
    // Claim first (Phase 5D refinement): the interface offers "Assign to me" before ordinary editing, so a
    // Recruiter works a record only once the database has confirmed it is theirs. This is a workflow choice,
    // not a security rule: the database still allows a Recruiter to edit an unassigned record, and notes stay
    // open to them exactly as recruiter_may_manage_record allows.
    return {
      state: "claimable",
      canEdit: false,
      canReassign: false,
      canClaim: true,
      canRelease: false,
      releaseBlockedReason: null,
      notes: "full",
      canAddNote: true,
      explanation: `This ${noun} is unassigned. Assign it to yourself to make changes.`,
    };
  }

  return {
    ...NO_ACCESS,
    state: "assigned-elsewhere",
    explanation: `This ${noun} is assigned to another team member. You can view it, but only they or an administrator can change it.`,
  };
}

/** How the current owner is described to this user: "You", a name, or "Unassigned". */
export function describeOwner(
  ctx: StaffContext | null | undefined,
  ownerId: string | null,
  ownerName: string | null,
): string {
  if (!ownerId) return "Unassigned";
  if (ctx && ownerId === ctx.id) return "You";
  return ownerName?.trim() || "Another team member";
}

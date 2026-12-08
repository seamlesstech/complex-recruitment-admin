import type { ProfileRole } from "@/lib/auth/roles";

/**
 * Phase 5B: how much of a candidate's document history the signed-in user may be shown, so the UI
 * can tell "nothing uploaded" from "not yours to see" without ever revealing what is hidden.
 *
 * This is PRESENTATION ONLY. The database decides which documents (and files) a user can read;
 * see supabase/migrations/20261202130000_candidate_document_access_control.sql. These rules mirror
 * that function so the screen is honest, but nothing here grants or withholds any access:
 *
 *   super_admin / admin_manager   every version                      -> "full"
 *   recruiter, owns the candidate every version                      -> "full"
 *   recruiter, otherwise          only versions linked to an application assigned to them
 *                                 (possibly none)                    -> "limited"
 *   viewer / anything else        no document access at all          -> "none"
 *
 * "limited" never discloses counts, file names or whether anything exists; `unassigned` only tells
 * a Recruiter that the record has no owner yet, so the claim workflow can be suggested.
 */
export type DocumentsAccess =
  | { level: "full" }
  | { level: "limited"; unassigned: boolean }
  | { level: "none" };

interface Viewer {
  role: ProfileRole | null | undefined;
  profileId: string | null | undefined;
}

const ADMIN_TIER: ReadonlySet<string> = new Set(["super_admin", "admin_manager"]);

/** Candidate Detail: the document list is the candidate's. */
export function resolveCandidateDocumentsAccess(
  viewer: Viewer & { candidateOwnerId: string | null },
): DocumentsAccess {
  if (!viewer.role || !viewer.profileId) return { level: "none" };
  if (ADMIN_TIER.has(viewer.role)) return { level: "full" };
  if (viewer.role !== "recruiter") return { level: "none" };
  if (viewer.candidateOwnerId === viewer.profileId) return { level: "full" };
  return { level: "limited", unassigned: viewer.candidateOwnerId === null };
}

/**
 * Application Detail: the list is the exact versions linked to this application. Whoever owns the
 * application, or the candidate, may read them; version numbering is only reliable (and only
 * shown) when the viewer can see ALL of the candidate's versions.
 */
export function resolveApplicationDocumentsAccess(
  viewer: Viewer & { applicationOwnerId: string | null; candidateOwnerId: string | null },
): DocumentsAccess {
  if (!viewer.role || !viewer.profileId) return { level: "none" };
  if (ADMIN_TIER.has(viewer.role)) return { level: "full" };
  if (viewer.role !== "recruiter") return { level: "none" };
  if (viewer.candidateOwnerId === viewer.profileId) return { level: "full" };
  // The claim hint is offered only when a claim is actually possible: the Phase 5B rule refuses a Recruiter's
  // claim on an application whose candidate is assigned to someone else.
  return {
    level: "limited",
    unassigned: viewer.applicationOwnerId === null && viewer.candidateOwnerId === null,
  };
}

/** True when the version numbering / current-or-superseded wording may be shown. */
export function showsVersionHistory(access: DocumentsAccess): boolean {
  return access.level === "full";
}

/**
 * The sentence shown when the list is empty. Worded so it is true both before and after the
 * Phase 5B database migration is applied (the Admin app is deployed first), and so it reveals
 * nothing about hidden documents: it never says that any exist, how many, or what they are called.
 */
export function emptyDocumentsMessage(access: DocumentsAccess): string {
  switch (access.level) {
    case "full":
      return "No documents on file yet.";
    case "none":
      return "Documents are not available for your role.";
    case "limited":
      return access.unassigned
        ? "No documents are available to you on this record. Use Assign to me at the top of this record to take it and see any documents connected to it."
        : "No documents are available to you on this record. Documents are visible to the assigned recruiter and administrators.";
  }
}

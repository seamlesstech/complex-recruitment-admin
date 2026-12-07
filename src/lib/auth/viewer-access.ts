import "server-only";
import { resolveCurrentProfile } from "./profile";

/**
 * Phase 5C: a Viewer has no read access to candidate, applicant, enquiry-contact or note data (enforced by
 * the database, not by this check). This only decides which query a page runs: the limited Viewer
 * projection or the full one. It is never an authorization decision, so a wrong answer here can only
 * show a page that finds nothing, never expose data.
 */
export async function isViewerSession(): Promise<boolean> {
  const resolution = await resolveCurrentProfile();
  return resolution.kind === "active" && resolution.profile.role === "viewer";
}

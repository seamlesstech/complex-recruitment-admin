/**
 * Phase 5C: the signed-in user's email as shown in the Admin shell and Settings. profiles.email is no
 * longer readable by any client session, so the address comes from the verified token claims
 * (`supabase.auth.getClaims()` checks the signature).
 *
 * DISPLAY ONLY. Identity is always the claims `sub` (the user id), and nothing authorizes on this value:
 *   - a claim can be absent (empty string here, the page shows a dash) or stale until the token refreshes
 *     after an Auth email change, and may differ from the copy stored in profiles.email;
 *   - re-authentication for a password change asks the Auth server for the current address
 *     (`auth.getUser()`) and checks the returned user id (see changePasswordAction);
 *   - invitation, resend and onboarding checks read profiles.email and the Auth user with the
 *     service role on the server, never from the client or from these claims.
 * Pure and free of server-only imports so it is unit-testable.
 */
export function emailFromClaims(claims: unknown): string {
  if (!claims || typeof claims !== "object") return "";
  const value = (claims as { email?: unknown }).email;
  return typeof value === "string" ? value.trim() : "";
}

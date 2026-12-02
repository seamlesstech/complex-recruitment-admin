/**
 * The decision logic for consuming a one-time invitation / password-setup
 * token. Written against injected dependencies so the security properties can
 * be tested directly:
 *
 *  - malformed input never reaches Supabase;
 *  - if anyone is already signed in, the token is NOT consumed and the
 *    existing session is left untouched;
 *  - after Supabase verifies the token, the resulting session must still pass
 *    assessOnboarding() (profile, invitation provenance, Invited status,
 *    verified email); otherwise that fresh session is ended immediately.
 *
 * It only ever answers "may this person continue to the set-password step".
 * It never activates anything: activation lives solely in
 * completeInvitation() after a password is actually set.
 */

import {
  isEmailLinkType,
  isTokenHashShape,
  reasonFromProviderError,
  type AuthErrorReason,
} from "./auth-link.ts";
import { denialToReason, type OnboardingAssessment } from "./onboarding-eligibility.ts";

export type AcceptLinkOutcome = { ok: true } | { ok: false; reason: AuthErrorReason | "signed_in" };

export interface AcceptLinkDeps {
  hasExistingSession(): Promise<boolean>;
  verifyOtp(
    tokenHash: string,
    type: "invite" | "recovery",
  ): Promise<{ userId: string | null; error: { status?: number; code?: string } | null }>;
  assess(userId: string): Promise<OnboardingAssessment>;
  /** Ends only the session this request just created in this browser. */
  signOutLocal(): Promise<void>;
  /** Sanitised: codes and statuses only, never tokens, links or emails. */
  log(event: { stage: "input" | "session" | "verify" | "assess" | "ok"; detail?: string }): void;
}

export async function runAcceptLink(
  deps: AcceptLinkDeps,
  input: { tokenHash: unknown; type: unknown },
): Promise<AcceptLinkOutcome> {
  if (!isTokenHashShape(input.tokenHash) || !isEmailLinkType(input.type)) {
    deps.log({ stage: "input", detail: "rejected" });
    return { ok: false, reason: "invalid" };
  }

  if (await deps.hasExistingSession()) {
    deps.log({ stage: "session", detail: "existing session, token not consumed" });
    return { ok: false, reason: "signed_in" };
  }

  const { userId, error } = await deps.verifyOtp(input.tokenHash, input.type);
  if (error || !userId) {
    deps.log({ stage: "verify", detail: `status=${error?.status ?? "none"} code=${error?.code ?? "none"}` });
    return { ok: false, reason: error ? reasonFromProviderError(error.code, error.status) : "invalid" };
  }

  const assessment = await deps.assess(userId);
  if (!assessment.ok) {
    deps.log({ stage: "assess", detail: assessment.denial });
    await deps.signOutLocal();
    return { ok: false, reason: denialToReason(assessment.denial) };
  }

  deps.log({ stage: "ok" });
  return { ok: true };
}

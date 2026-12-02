/**
 * Completing onboarding: set the first password, then (and only then) move
 * the caller's OWN profile Invited -> Active. Dependencies are injected so the
 * ordering guarantees are testable:
 *
 *   1. identity comes from the server-verified session, never from the client;
 *   2. assessOnboarding() runs BEFORE the password is touched, so an
 *      uninvited, disabled or already-active account cannot change a password
 *      or activate itself through this path;
 *   3. activation is conditional on status = 'invited' for that same id.
 */

import { denialToReason, type OnboardingAssessment } from "./onboarding-eligibility.ts";

export type CompleteInvitationResult = { ok: true } | { ok: false; error: string };

export interface CompleteInvitationDeps {
  getSessionUserId(): Promise<string | null>;
  assess(userId: string): Promise<OnboardingAssessment>;
  validatePassword(password: string): string | null;
  /** Updates the password of the session user (and nobody else). */
  updatePassword(password: string): Promise<boolean>;
  /** UPDATE profiles SET status='active' WHERE id = userId AND status = 'invited'. */
  activate(userId: string): Promise<{ activated: boolean; failed: boolean }>;
  log(event: { stage: string; detail?: string }): void;
}

export async function runCompleteInvitation(
  deps: CompleteInvitationDeps,
  newPassword: string,
  confirmPassword: string,
): Promise<CompleteInvitationResult> {
  const userId = await deps.getSessionUserId();
  if (!userId) {
    return { ok: false, error: "Your invitation link has expired. Please ask for a new one." };
  }

  const assessment = await deps.assess(userId);
  if (!assessment.ok) {
    deps.log({ stage: "assess", detail: assessment.denial });
    const reason = denialToReason(assessment.denial);
    return {
      ok: false,
      error:
        reason === "already_active"
          ? "This invitation has already been used or is no longer pending."
          : "This invitation can't be completed with this account. Please contact your administrator.",
    };
  }

  if (newPassword !== confirmPassword) {
    return { ok: false, error: "New password and confirmation do not match." };
  }
  const policyError = deps.validatePassword(newPassword);
  if (policyError) {
    return { ok: false, error: policyError };
  }

  if (!(await deps.updatePassword(newPassword))) {
    return { ok: false, error: "Could not set your password. Please try again." };
  }

  const { activated, failed } = await deps.activate(userId);
  if (failed) {
    deps.log({ stage: "activate", detail: "failed" });
    return {
      ok: false,
      error: "Your password was set, but your account could not be activated. Please contact support.",
    };
  }
  if (!activated) {
    return { ok: false, error: "This invitation has already been used or is no longer pending." };
  }

  return { ok: true };
}

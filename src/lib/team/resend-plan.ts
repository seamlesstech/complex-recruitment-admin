/**
 * Pure planning and error-classification for "Resend invitation". No
 * framework or Supabase imports, so it is unit-testable and reviewable in one
 * place.
 *
 * Why two mechanisms: Supabase's invite endpoint only works for an account
 * whose email is still unconfirmed. Once the invitee has opened a link (so the
 * Auth user is confirmed) but never finished setting a password, inviting
 * again fails with 422 email_exists. That account is still Invited in our
 * profiles table, and needs a password-setup link instead.
 */

import type { AuthUserFacts, ProfileFacts } from "../auth/onboarding-eligibility";

/** Supabase's own per-user minimum interval between emails (Rate Limits settings). */
export const RESEND_COOLDOWN_SECONDS = 60;

export type ResendRefusal =
  | "not_found"
  | "already_active"
  | "disabled"
  | "inconsistent"
  | "cooldown";

export type ResendPlan =
  /** Unconfirmed Auth user: re-send the invitation (supabase.auth.admin.inviteUserByEmail). */
  | { kind: "invite" }
  /** Confirmed Auth user, profile still Invited: send a password-setup link. */
  | { kind: "recovery" }
  | { kind: "refuse"; reason: ResendRefusal; retryAfterSeconds?: number };

export interface ResendAuthUserFacts extends AuthUserFacts {
  confirmation_sent_at?: string | null;
  recovery_sent_at?: string | null;
}

function toTime(value: string | null | undefined): number {
  if (!value) return Number.NEGATIVE_INFINITY;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

/**
 * Decides what a resend should do, using only server-read facts. The
 * cooldown is derived from the provider's own timestamps (the last time
 * Supabase says it issued an invite/confirmation/recovery email), so it holds
 * across server instances and page reloads without any extra storage.
 */
export function planResend(input: {
  profile: ProfileFacts | null | undefined;
  authUser: ResendAuthUserFacts | null | undefined;
  now?: number;
}): ResendPlan {
  const now = input.now ?? Date.now();
  const { profile, authUser } = input;

  if (!profile) return { kind: "refuse", reason: "not_found" };
  if (profile.status === "active") return { kind: "refuse", reason: "already_active" };
  if (profile.status === "disabled") return { kind: "refuse", reason: "disabled" };
  if (profile.status !== "invited") return { kind: "refuse", reason: "inconsistent" };

  // The Auth user must exist and be the very same identity as the profile.
  if (!authUser || authUser.id !== profile.id) return { kind: "refuse", reason: "inconsistent" };
  if (!authUser.email || authUser.email.toLowerCase() !== profile.email.toLowerCase()) {
    return { kind: "refuse", reason: "inconsistent" };
  }
  if (toTime(authUser.banned_until) > now) return { kind: "refuse", reason: "disabled" };

  const lastSent = Math.max(
    toTime(authUser.confirmation_sent_at),
    toTime(authUser.recovery_sent_at),
    toTime(authUser.invited_at),
  );
  if (Number.isFinite(lastSent)) {
    const elapsedSeconds = (now - lastSent) / 1000;
    if (elapsedSeconds < RESEND_COOLDOWN_SECONDS) {
      // A timestamp slightly in the future (clock skew) still yields a sane wait.
      const remaining = Math.ceil(RESEND_COOLDOWN_SECONDS - Math.max(elapsedSeconds, 0));
      return { kind: "refuse", reason: "cooldown", retryAfterSeconds: remaining };
    }
  }

  const confirmed = Number.isFinite(toTime(authUser.email_confirmed_at));
  if (!confirmed) return { kind: "invite" };

  // Confirmed but still Invited: only recover accounts that were genuinely
  // invited by an administrator. A confirmed account with no invitation
  // provenance is an inconsistent state, not something a resend may "fix".
  if (!Number.isFinite(toTime(authUser.invited_at))) {
    return { kind: "refuse", reason: "inconsistent" };
  }
  return { kind: "recovery" };
}

export type ProviderFailureKind = "email_exists" | "rate_limited" | "send_failed" | "other";

/** Classifies a Supabase Auth error from an email-sending call. Inputs are the SDK error's status and code only. */
export function classifyProviderFailure(error: { status?: number; code?: string } | null | undefined): ProviderFailureKind {
  const code = (error?.code ?? "").toLowerCase();
  const status = error?.status;
  if (code === "email_exists" || code === "user_already_exists") return "email_exists";
  if (status === 429 || code === "over_email_send_rate_limit" || code === "over_request_rate_limit") {
    return "rate_limited";
  }
  if (typeof status === "number" && status >= 500) return "send_failed";
  return "other";
}

export function refusalMessage(reason: ResendRefusal, retryAfterSeconds?: number): string {
  switch (reason) {
    case "not_found":
      return "Team member not found.";
    case "already_active":
      return "This team member has already joined, so there is no pending invitation to resend.";
    case "disabled":
      return "This account is disabled, so an invitation cannot be resent.";
    case "inconsistent":
      return "This invitation can't be resent because the account is in an unexpected state. Please contact support.";
    case "cooldown":
      return `An email was sent recently. You can resend again in ${Math.max(retryAfterSeconds ?? RESEND_COOLDOWN_SECONDS, 1)} seconds.`;
  }
}

export function failureMessage(kind: ProviderFailureKind): string {
  switch (kind) {
    case "rate_limited":
      return "Too many emails have been sent recently. Please wait a few minutes and try again.";
    case "send_failed":
      return "The invitation email could not be sent. Please try again later.";
    default:
      return "Could not resend the invitation. Please try again.";
  }
}

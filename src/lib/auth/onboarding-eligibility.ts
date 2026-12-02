/**
 * The single, pure decision about whether a session may complete team-member
 * onboarding (set a first password and move Invited -> Active).
 *
 * An Invited profile on its own is NEVER enough. handle_new_user() creates an
 * Invited profile for every new Auth user regardless of how that user came to
 * exist, so the profile row says nothing about whether anyone actually
 * invited this person. The proof of an administrative invitation is
 * auth.users.invited_at: GoTrue sets it only through the admin invite / link
 * endpoints (which need the service-role key), it is not reachable through
 * PostgREST or any public Auth endpoint, and unlike user_metadata the account
 * holder cannot edit it. user_metadata is deliberately never consulted.
 *
 * Everything is evaluated from facts the server read itself (the verified
 * session's user id, the profile and the Auth user fetched with the service
 * role). Nothing from the URL or the client is an input.
 */

import type { AuthErrorReason } from "./auth-link";

export type ProfileStatusFact = "active" | "invited" | "disabled";

export interface ProfileFacts {
  id: string;
  email: string;
  status: ProfileStatusFact;
}

export interface AuthUserFacts {
  id: string;
  email?: string | null;
  invited_at?: string | null;
  email_confirmed_at?: string | null;
  banned_until?: string | null;
}

export type OnboardingDenial =
  | "no_profile"
  | "no_auth_user"
  | "mismatch"
  | "already_active"
  | "inactive"
  | "banned"
  | "not_invited"
  | "unverified";

export type OnboardingAssessment = { ok: true } | { ok: false; denial: OnboardingDenial };

function isPastTimestamp(value: string | null | undefined, now: number): boolean {
  if (!value) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && time > now;
}

function isRealTimestamp(value: string | null | undefined): boolean {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

export function assessOnboarding(input: {
  /** The id of the verified session's user (from getUser/getClaims), never from the client. */
  sessionUserId: string | null | undefined;
  profile: ProfileFacts | null | undefined;
  authUser: AuthUserFacts | null | undefined;
  now?: number;
}): OnboardingAssessment {
  const now = input.now ?? Date.now();
  const { sessionUserId, profile, authUser } = input;

  if (!sessionUserId) return { ok: false, denial: "no_auth_user" };
  if (!profile) return { ok: false, denial: "no_profile" };
  if (!authUser) return { ok: false, denial: "no_auth_user" };

  // The session, the Auth user and the profile must all be the same identity.
  if (authUser.id !== sessionUserId || profile.id !== sessionUserId) {
    return { ok: false, denial: "mismatch" };
  }
  if (!authUser.email || authUser.email.toLowerCase() !== profile.email.toLowerCase()) {
    return { ok: false, denial: "mismatch" };
  }

  if (profile.status === "disabled") return { ok: false, denial: "inactive" };
  if (profile.status === "active") return { ok: false, denial: "already_active" };
  if (profile.status !== "invited") return { ok: false, denial: "inactive" };

  if (isPastTimestamp(authUser.banned_until, now)) return { ok: false, denial: "banned" };

  // Genuine administrative invitation provenance (see the header comment).
  if (!isRealTimestamp(authUser.invited_at)) return { ok: false, denial: "not_invited" };

  // The email was verified (the one-time link proved control of the inbox).
  if (!isRealTimestamp(authUser.email_confirmed_at)) return { ok: false, denial: "unverified" };

  return { ok: true };
}

/** Which allow-listed error copy a denial maps to. Never reveals which check failed beyond this. */
export function denialToReason(denial: OnboardingDenial): AuthErrorReason {
  switch (denial) {
    case "already_active":
      return "already_active";
    case "inactive":
    case "banned":
      return "inactive";
    default:
      return "invalid";
  }
}

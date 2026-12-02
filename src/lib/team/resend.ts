/**
 * The orchestration behind "Resend invitation", written against injected
 * dependencies so every branch (and every provider failure) can be tested
 * without Supabase. src/lib/team/actions.ts wires the real clients in.
 *
 * Order of operations, all server-side:
 *   1. the caller was already verified as an active Super Admin by the action;
 *   2. load the target profile and its Auth user and reconcile them;
 *   3. planResend() decides: invite / password-setup link / refuse;
 *   4. send, and report success only once the provider has accepted the request.
 * Nothing here ever changes a profile (so resending can never activate an
 * account), deletes anything, or creates anything.
 */

import type { ProfileFacts } from "../auth/onboarding-eligibility";
import {
  RESEND_COOLDOWN_SECONDS,
  classifyProviderFailure,
  failureMessage,
  planResend,
  refusalMessage,
  type ResendAuthUserFacts,
} from "./resend-plan.ts";

export type ResendResult =
  | { ok: true; cooldownSeconds: number }
  | { ok: false; error: string; retryAfterSeconds?: number };

export interface ProviderError {
  status?: number;
  code?: string;
}

export interface ResendLogEvent {
  /** First 8 characters of the profile id only. Never an email, token or link. */
  profile: string;
  plan: "invite" | "recovery" | "refuse";
  outcome: "sent" | "refused" | "provider_error";
  refusal?: string;
  providerStatus?: number;
  providerCode?: string;
}

export interface ResendDeps {
  loadProfile(profileId: string): Promise<ProfileFacts | null>;
  loadAuthUser(profileId: string): Promise<ResendAuthUserFacts | null>;
  /** supabase.auth.admin.inviteUserByEmail: only valid while the Auth user is unconfirmed. */
  sendInvite(email: string): Promise<ProviderError | null>;
  /** A password-setup link through Supabase's own email delivery. */
  sendRecovery(email: string): Promise<ProviderError | null>;
  now(): number;
  log(event: ResendLogEvent): void;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Best-effort in-process guard against concurrent resends for the same member
 * (a double click, two tabs). It cannot span separate serverless instances;
 * across instances the provider's own per-user timestamps (the cooldown in
 * planResend) and Supabase's per-user rate limit are the backstop.
 */
const defaultInFlight = new Set<string>();

export async function runResend(
  deps: ResendDeps,
  profileId: string,
  inFlight: Set<string> = defaultInFlight,
): Promise<ResendResult> {
  if (typeof profileId !== "string" || !UUID_PATTERN.test(profileId)) {
    return { ok: false, error: refusalMessage("not_found") };
  }
  const tag = profileId.slice(0, 8);

  if (inFlight.has(profileId)) {
    return { ok: false, error: "A resend is already in progress for this team member. Please wait a moment." };
  }
  inFlight.add(profileId);

  try {
    const profile = await deps.loadProfile(profileId);
    const authUser = profile ? await deps.loadAuthUser(profileId) : null;
    const plan = planResend({ profile, authUser, now: deps.now() });

    if (plan.kind === "refuse") {
      deps.log({ profile: tag, plan: "refuse", outcome: "refused", refusal: plan.reason });
      return {
        ok: false,
        error: refusalMessage(plan.reason, plan.retryAfterSeconds),
        retryAfterSeconds: plan.retryAfterSeconds,
      };
    }
    // planResend only returns a non-refusal plan for a real profile + Auth user.
    const target = profile as ProfileFacts;
    let method: "invite" | "recovery" = plan.kind;

    let error: ProviderError | null =
      method === "invite" ? await deps.sendInvite(target.email) : await deps.sendRecovery(target.email);

    // The account was confirmed between our read and the send: Supabase refuses
    // to re-invite it. Fall back to a password-setup link, but only for an
    // account that carries genuine invitation provenance.
    if (method === "invite" && error && classifyProviderFailure(error) === "email_exists") {
      const fresh = await deps.loadAuthUser(profileId);
      const replan = planResend({ profile: target, authUser: fresh, now: deps.now() });
      if (replan.kind === "refuse") {
        deps.log({ profile: tag, plan: "invite", outcome: "refused", refusal: replan.reason });
        return {
          ok: false,
          error: refusalMessage(replan.reason, replan.retryAfterSeconds),
          retryAfterSeconds: replan.retryAfterSeconds,
        };
      }
      if (replan.kind !== "recovery") {
        // Still unconfirmed yet Supabase said the user exists: not something to guess around.
        deps.log({ profile: tag, plan: "invite", outcome: "provider_error", providerCode: "email_exists" });
        return { ok: false, error: failureMessage("other") };
      }
      method = "recovery";
      error = await deps.sendRecovery(target.email);
    }

    if (error) {
      deps.log({
        profile: tag,
        plan: method,
        outcome: "provider_error",
        providerStatus: error.status,
        providerCode: error.code,
      });
      return { ok: false, error: failureMessage(classifyProviderFailure(error)) };
    }

    deps.log({ profile: tag, plan: method, outcome: "sent" });
    return { ok: true, cooldownSeconds: RESEND_COOLDOWN_SECONDS };
  } finally {
    inFlight.delete(profileId);
  }
}

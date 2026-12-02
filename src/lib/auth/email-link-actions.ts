"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { AuthErrorReason } from "./auth-link";
import { runAcceptLink } from "./accept-link";
import { loadOnboardingAssessment } from "./onboarding";

export type AcceptEmailLinkResult = { ok: false; reason: AuthErrorReason | "signed_in" };

/**
 * Consumes a one-time invitation / password-setup token. Called only from the
 * explicit "Continue" button on /auth/confirm, never from a page load, so an
 * email scanner's GET cannot use the token up.
 *
 * On success this redirects to /invite/set-password (the user is then
 * signed in with a verified session for the token's own account); on any
 * failure it returns an allow-listed reason and never a raw provider error.
 * See runAcceptLink() for the security properties.
 */
export async function acceptEmailLinkAction(input: {
  tokenHash: string;
  type: string;
}): Promise<AcceptEmailLinkResult> {
  const supabase = await createClient();

  const outcome = await runAcceptLink(
    {
      async hasExistingSession() {
        // getUser() validates against Auth, so a stale or revoked cookie does
        // not count as "someone is signed in".
        const { data } = await supabase.auth.getUser();
        return Boolean(data.user);
      },
      async verifyOtp(tokenHash, type) {
        const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
        return {
          userId: data.user?.id ?? null,
          error: error ? { status: error.status, code: error.code } : null,
        };
      },
      assess: loadOnboardingAssessment,
      async signOutLocal() {
        await supabase.auth.signOut({ scope: "local" });
      },
      log({ stage, detail }) {
        // Denials only (stage and a fixed reason code); successes are not logged.
        if (stage !== "ok") console.warn(`acceptEmailLinkAction: ${stage}${detail ? ` (${detail})` : ""}`);
      },
    },
    input,
  );

  if (!outcome.ok) return outcome;
  redirect("/invite/set-password");
}

/**
 * Ends the CURRENT browser session only, at the user's explicit request,
 * without redirecting: /auth/confirm holds the invitation token in memory
 * across this call so the user can continue straight away.
 */
export async function signOutForInvitationAction(): Promise<{ ok: boolean }> {
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "local" });
  return { ok: !error };
}

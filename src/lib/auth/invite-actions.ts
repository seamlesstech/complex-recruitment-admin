"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadOnboardingAssessment } from "./onboarding";
import { runCompleteInvitation, type CompleteInvitationResult } from "./complete-invitation";
import { validatePassword } from "./password-policy";

export type { CompleteInvitationResult };

/**
 * Completes onboarding for an invited team member: sets their first
 * password (via their own session) and, only then, transitions their OWN
 * profile from Invited to Active.
 *
 * An Invited profile is never sufficient on its own. Before anything is
 * written, runCompleteInvitation() requires (see onboarding-eligibility.ts):
 * the server-verified session user, a matching profile and Auth user, an
 * Invited (not Active/Disabled) status, genuine administrative invitation
 * provenance (auth.users.invited_at, set only via the service-role invite
 * endpoints and not editable by the account holder), and a verified email.
 * user_metadata is never consulted.
 *
 * The Invited -> Active write goes through the privileged admin client
 * (service role bypasses the protect_profile_privileged_fields trigger that
 * stops a client self-promoting). It is the one narrow, deliberate exception:
 *   - the target row is the verified session's own id (never client input);
 *   - it only fires `.eq("status", "invited")`, so it is a no-op on any row
 *     that is not genuinely still Invited;
 *   - it can never set role, and status can only ever become 'active' here.
 * No RLS policy or trigger is modified to make this possible.
 */
export async function completeInvitationAction(
  newPassword: string,
  confirmPassword: string,
): Promise<CompleteInvitationResult> {
  const supabase = await createClient();

  const result = await runCompleteInvitation(
    {
      async getSessionUserId() {
        // getUser() asks Supabase Auth to validate the session (it detects
        // revoked sessions); this is the identity everything else is checked against.
        const { data, error } = await supabase.auth.getUser();
        return error ? null : (data.user?.id ?? null);
      },
      assess: loadOnboardingAssessment,
      validatePassword,
      async updatePassword(password) {
        const { error } = await supabase.auth.updateUser({ password });
        return !error;
      },
      async activate(userId) {
        const admin = createAdminClient();
        const { data, error } = await admin
          .from("profiles")
          .update({ status: "active", joined_at: new Date().toISOString() })
          .eq("id", userId)
          .eq("status", "invited")
          .select("id")
          .maybeSingle();
        return { activated: Boolean(data), failed: Boolean(error) };
      },
      log({ stage, detail }) {
        console.error(`completeInvitationAction: ${stage}${detail ? ` (${detail})` : ""}`);
      },
    },
    newPassword,
    confirmPassword,
  );

  if (!result.ok) return result;
  redirect("/");
}

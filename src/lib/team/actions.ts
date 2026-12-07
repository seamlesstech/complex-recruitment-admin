"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireActiveProfile } from "@/lib/auth/profile";
import { createAdminClient } from "@/lib/supabase/admin";
import { createStatelessAuthClient } from "@/lib/supabase/stateless";
import { ALL_PROFILE_ROLES, type ProfileRole } from "@/lib/auth/roles";
import { runResend, type ResendResult } from "./resend";

export type TeamActionResult = { ok: true } | { ok: false; error: string };

/**
 * Derived from the current request, not a configured env var — this app has
 * no NEXT_PUBLIC_SITE_URL, and deriving it here means invitations work
 * correctly in local dev and on whatever the actual deployed Admin domain
 * is, without needing a value kept in sync by hand.
 */
async function getBaseUrl(): Promise<string> {
  const headerList = await headers();
  const host = headerList.get("host") ?? "localhost:3000";
  const proto = headerList.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * Invites a new team member. Super Admin-only, enforced server-side (never
 * trusted from the client hiding the button) via requireActiveProfile()'s
 * real, RLS-backed profile plus an explicit role check here.
 *
 * Auth account creation and the Invited -> role assignment both go through
 * the privileged admin client (service role) — this is exactly the "inviting
 * a team member" use documented as this client's scope in
 * src/lib/supabase/admin.ts. Everything else here (the pre-check read) uses
 * the caller's own authenticated session, RLS-gated as normal.
 */
export async function inviteTeamMemberAction(input: {
  fullName: string;
  email: string;
  role: ProfileRole;
}): Promise<TeamActionResult> {
  const caller = await requireActiveProfile();
  if (caller.role !== "super_admin") {
    return { ok: false, error: "Only Super Admin can invite team members." };
  }

  const fullName = input.fullName.trim();
  const email = input.email.trim().toLowerCase();
  const role = input.role;

  if (!fullName) return { ok: false, error: "Full name is required." };
  if (!isValidEmail(email)) return { ok: false, error: "Enter a valid email address." };
  if (!ALL_PROFILE_ROLES.includes(role)) return { ok: false, error: "Select a valid role." };

  // Phase 5C: profiles.email is not readable by any client session, so the duplicate check runs with the
  // service role. The caller was verified as a Super Admin above and only the status is read back.
  const admin = createAdminClient();
  const { data: existingProfile } = await admin
    .from("profiles")
    .select("status")
    .eq("email", email)
    .maybeSingle();

  if (existingProfile) {
    if (existingProfile.status === "active") {
      return { ok: false, error: "This person is already an active team member." };
    }
    if (existingProfile.status === "invited") {
      return {
        ok: false,
        error: "This person already has a pending invitation — use Resend invitation instead.",
      };
    }
    return { ok: false, error: "An account already exists for this email address." };
  }

  const baseUrl = await getBaseUrl();

  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { display_name: fullName },
    redirectTo: `${baseUrl}/auth/confirm`,
  });

  if (inviteError || !invited.user) {
    console.error(
      "inviteTeamMemberAction: invite failed",
      JSON.stringify({ status: inviteError?.status, code: inviteError?.code }),
    );
    return { ok: false, error: "Could not send the invitation. Please try again." };
  }

  // handle_new_user() already created the profile row as role='viewer',
  // status='invited'. Assigning the Super Admin-selected role here, via the
  // service-role client, is the one place that role is ever set for a new
  // team member — auth.uid() is null for a service-role connection, which is
  // the documented trusted-administrative-context carve-out in
  // protect_profile_privileged_fields() (rls_foundation.sql).
  // .select("id"): a zero-row UPDATE raises no error, so without it a missing or
  // no-longer-Invited profile would be reported as "role set" while the member
  // silently stayed the least-privileged Viewer.
  const { data: roleRows, error: roleError } = await admin
    .from("profiles")
    .update({ role })
    .eq("id", invited.user.id)
    .eq("status", "invited")
    .select("id");

  if (roleError || roleRows?.length !== 1) {
    console.error(
      "inviteTeamMemberAction: role assignment failed",
      JSON.stringify({ code: roleError?.code ?? "no_row_updated" }),
    );
    return {
      ok: false,
      error: "The invitation was sent, but the role could not be set. Please contact support.",
    };
  }

  revalidatePath("/team");
  return { ok: true };
}

/**
 * Resends the onboarding email for a still-Invited team member. Super
 * Admin-only, enforced server-side. The branching lives in runResend() /
 * planResend():
 *
 *  - Auth user still unconfirmed  -> supabase.auth.admin.inviteUserByEmail
 *    (the supported resend; Supabase replaces the earlier token);
 *  - Auth user confirmed but the profile still Invited (they opened a link and
 *    never finished) -> a password-setup email through Supabase's own
 *    delivery, because inviteUserByEmail refuses a confirmed account (422
 *    email_exists);
 *  - Active, Disabled, missing or inconsistent accounts, and anything inside
 *    the 60 second per-user cooldown -> refused with a clear message.
 *
 * It never changes the profile, so resending can never activate anyone, and
 * it keeps the original Auth user id, profile id and role.
 */
export async function resendInvitationAction(profileId: string): Promise<ResendResult> {
  const caller = await requireActiveProfile();
  if (caller.role !== "super_admin") {
    return { ok: false, error: "Only Super Admin can resend invitations." };
  }

  const baseUrl = await getBaseUrl();
  const redirectTo = `${baseUrl}/auth/confirm`;
  const admin = createAdminClient();

  const result = await runResend(
    {
      async loadProfile(id) {
        const { data } = await admin.from("profiles").select("id, email, status").eq("id", id).maybeSingle();
        return data ? { id: data.id, email: data.email, status: data.status } : null;
      },
      async loadAuthUser(id) {
        const { data } = await admin.auth.admin.getUserById(id);
        const user = data?.user;
        return user
          ? {
              id: user.id,
              email: user.email,
              invited_at: user.invited_at,
              email_confirmed_at: user.email_confirmed_at,
              banned_until: user.banned_until,
              confirmation_sent_at: user.confirmation_sent_at,
              recovery_sent_at: user.recovery_sent_at,
            }
          : null;
      },
      async sendInvite(email) {
        const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo });
        return error ? { status: error.status, code: error.code } : null;
      },
      async sendRecovery(email) {
        const { error } = await createStatelessAuthClient().auth.resetPasswordForEmail(email, { redirectTo });
        return error ? { status: error.status, code: error.code } : null;
      },
      now: () => Date.now(),
      log(event) {
        // Sanitised by construction: a short profile id tag, the chosen method,
        // and the provider's status/code. Never an email, token or link.
        console.error("resendInvitationAction:", JSON.stringify(event));
      },
    },
    profileId,
  );

  if (result.ok) revalidatePath("/team");
  return result;
}

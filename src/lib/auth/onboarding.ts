import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { assessOnboarding, type OnboardingAssessment } from "./onboarding-eligibility";

/**
 * Reads the profile and the Auth user for `userId` with the service role (an
 * invited profile is invisible to the RLS-bound client by design) and runs
 * the pure eligibility decision on them. `userId` must come from a
 * server-verified session, never from the URL or the client.
 *
 * Read-only: this never writes to either table.
 */
export async function loadOnboardingAssessment(userId: string): Promise<OnboardingAssessment> {
  const admin = createAdminClient();

  const [{ data: profile }, authResult] = await Promise.all([
    admin.from("profiles").select("id, email, status").eq("id", userId).maybeSingle(),
    admin.auth.admin.getUserById(userId),
  ]);

  const authUser = authResult.data?.user ?? null;

  return assessOnboarding({
    sessionUserId: userId,
    profile: profile ? { id: profile.id, email: profile.email, status: profile.status } : null,
    authUser: authUser
      ? {
          id: authUser.id,
          email: authUser.email,
          invited_at: authUser.invited_at,
          email_confirmed_at: authUser.email_confirmed_at,
          banned_until: authUser.banned_until,
        }
      : null,
  });
}

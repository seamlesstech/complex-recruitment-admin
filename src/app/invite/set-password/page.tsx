import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AuthShell } from "@/components/auth/AuthShell";
import { AuthErrorCard } from "@/components/auth/AuthErrorCard";
import { SetPasswordForm } from "@/components/login/SetPasswordForm";
import { loadOnboardingAssessment } from "@/lib/auth/onboarding";
import { denialToReason } from "@/lib/auth/onboarding-eligibility";

/**
 * Outside the (admin) route group deliberately — an invitee has a real
 * Supabase session at this point (established by /auth/confirm) but their
 * profile is still status = 'invited', which requireActiveProfile() treats
 * as no access at all. The eligibility check reads through the privileged
 * admin client (bypassing RLS) purely to ask "is this a genuine, pending,
 * administratively-invited account"; it never grants operational access.
 *
 * Reaching this URL is not itself proof of anything: a session alone, or an
 * Invited profile alone, is not enough (see onboarding-eligibility.ts).
 * completeInvitationAction() re-runs the same check before anything changes.
 */
export default async function SetPasswordPage() {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;

  if (!userId) {
    redirect("/login");
  }

  const assessment = await loadOnboardingAssessment(userId);

  if (!assessment.ok) {
    // An already-active member has nothing to do here.
    if (assessment.denial === "already_active") {
      redirect("/");
    }
    // Disabled, uninvited or otherwise ineligible: show the allow-listed error
    // with an explicit sign-out (a Server Component cannot clear cookies itself).
    return <AuthErrorCard reason={denialToReason(assessment.denial)} signedIn />;
  }

  return (
    <AuthShell title="Set your password" description="Welcome to Complex Admin — finish setting up your account.">
      <SetPasswordForm />
    </AuthShell>
  );
}

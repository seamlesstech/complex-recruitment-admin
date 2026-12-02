import Link from "next/link";
import { MailWarning } from "lucide-react";
import { AuthShell } from "@/components/auth/AuthShell";
import { authPrimaryButton, authSecondaryButton } from "@/components/auth/authButtonStyles";
import { signOutAction } from "@/lib/auth/actions";
import type { AuthErrorReason } from "@/lib/auth/auth-link";

/**
 * Static, allow-listed copy for every reason /auth/error can show. Nothing
 * here is derived from the URL beyond picking a key, so no Supabase message,
 * error code or parameter is ever displayed.
 *
 * Supabase returns the same error for an expired link and an already-used one,
 * so "invalid" deliberately covers both without claiming to know which.
 */
const COPY: Record<AuthErrorReason, { title: string; description: string }> = {
  invalid: {
    title: "Invitation expired or invalid",
    description:
      "This invitation link is no longer valid. Please contact your administrator to request a new invitation.",
  },
  inactive: {
    title: "Account not active",
    description: "Your Complex Admin account is not currently active. Please contact your administrator.",
  },
  already_active: {
    title: "Account already set up",
    description:
      "This account is already active. Sign in with your existing password, or contact your administrator if you need help.",
  },
  rate_limited: {
    title: "Too many attempts",
    description: "Please wait a few minutes and try again.",
  },
  unknown: {
    title: "Something went wrong",
    description:
      "We couldn't complete your sign-in. Please try again, or contact your administrator if this keeps happening.",
  },
};

export function AuthErrorCard({ reason, signedIn }: { reason: AuthErrorReason; signedIn: boolean }) {
  const { title, description } = COPY[reason];

  return (
    <AuthShell title={title} description={description}>
      <div className="flex flex-col items-center gap-6">
        <span
          aria-hidden="true"
          className="flex h-12 w-12 items-center justify-center rounded-full border border-red-line bg-red-tint text-complex-red"
        >
          <MailWarning size={22} />
        </span>

        <div className="flex w-full flex-col gap-3">
          {signedIn ? (
            <>
              <Link href="/" className={authPrimaryButton}>
                Back to dashboard
              </Link>
              <form action={signOutAction}>
                <button type="submit" className={authSecondaryButton}>
                  Sign out
                </button>
              </form>
            </>
          ) : (
            <Link href="/login" className={authPrimaryButton}>
              Return to sign in
            </Link>
          )}
        </div>
      </div>
    </AuthShell>
  );
}

"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthShell } from "@/components/auth/AuthShell";
import { authPrimaryButton, authSecondaryButton } from "@/components/auth/authButtonStyles";
import { parseAuthParams, type ParsedAuthParams } from "@/lib/auth/auth-link";
import { acceptEmailLinkAction, signOutForInvitationAction } from "@/lib/auth/email-link-actions";

/**
 * The page an invitation or password-setup email points at. It does NOT
 * consume the one-time token on load: it captures it from the URL fragment
 * into memory only, removes it from the address bar, and waits for the
 * recipient to press "Continue". That keeps email scanners and link
 * previews (which fetch URLs without clicking buttons) from burning it.
 *
 * The token is never rendered, never written to localStorage/sessionStorage,
 * cookies or the console, and is sent only to acceptEmailLinkAction (which
 * hands it to Supabase's verifyOtp). If someone is already signed in, the
 * existing session is left alone until they explicitly choose to sign out.
 */

type Phase = "ready" | "switch" | "working";

// A pure read of the fragment (no side effects): safe to run during render,
// including React's development-mode double invocation of initialisers.
function readLink(): ParsedAuthParams {
  return parseAuthParams(window.location.hash);
}

const noopSubscribe = () => () => {};

function Checking() {
  return (
    <AuthShell title="Checking your link…" description="One moment please.">
      {null}
    </AuthShell>
  );
}

export function ConfirmEmailLink({ signedInEmail }: { signedInEmail: string | null }) {
  // The fragment only exists in the browser: render a neutral placeholder on
  // the server and during hydration, then the real UI.
  const isClient = useSyncExternalStore(noopSubscribe, () => true, () => false);
  if (!isClient) return <Checking />;
  return <ConfirmInner signedInEmail={signedInEmail} />;
}

function ConfirmInner({ signedInEmail }: { signedInEmail: string | null }) {
  const router = useRouter();
  // The token lives in this component's memory only (never storage, cookies or the DOM).
  const [link] = useState(readLink);
  const [phase, setPhase] = useState<Phase>(signedInEmail ? "switch" : "ready");
  const [currentEmail, setCurrentEmail] = useState<string | null>(signedInEmail);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    // Whatever the fragment held is removed from the visible URL as soon as it
    // has been captured. Done in an effect, not during render, because Next's
    // router listens to history changes.
    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname);
    }
    if (link.kind !== "token") {
      router.replace(`/auth/error?reason=${link.kind === "error" ? link.reason : "invalid"}`);
    }
  }, [link, router]);

  if (link.kind !== "token") return <Checking />;

  async function handleContinue() {
    if (link.kind !== "token") return;
    setNotice(null);
    setPhase("working");
    // The one-time token is handed to the server exactly once, by this click.
    const result = await acceptEmailLinkAction({ tokenHash: link.tokenHash, type: link.type });
    // Success redirects away; reaching this point means it did not succeed.
    if (result.reason === "signed_in") {
      // A session appeared between page load and click. Nothing was consumed,
      // so keep the token and ask the user what to do.
      setCurrentEmail("your current account");
      setPhase("switch");
      return;
    }
    router.replace(`/auth/error?reason=${result.reason}`);
  }

  async function handleSignOutAndContinue() {
    setNotice(null);
    setPhase("working");
    const { ok } = await signOutForInvitationAction();
    if (!ok) {
      setNotice("We couldn't sign you out. Please try again.");
      setPhase("switch");
      return;
    }
    setCurrentEmail(null);
    setPhase("ready");
  }

  // "working" while still showing the sign-out state (currentEmail still set).
  if (phase === "switch" || (phase === "working" && currentEmail)) {
    return (
      <AuthShell
        title="You're already signed in."
        description="Sign out of your current account to continue with this invitation."
      >
        <div className="flex flex-col gap-5">
          {currentEmail ? (
            <p className="text-center text-sm text-fg-muted">
              Signed in as <span className="font-medium text-fg">{currentEmail}</span>
            </p>
          ) : null}
          {notice ? (
            <p role="alert" className="text-center text-sm font-medium text-complex-red">
              {notice}
            </p>
          ) : null}
          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={handleSignOutAndContinue}
              disabled={phase === "working"}
              className={authPrimaryButton}
            >
              {phase === "working" ? "Signing out…" : "Sign out and continue"}
            </button>
            <Link href="/" className={authSecondaryButton}>
              Back to dashboard
            </Link>
          </div>
        </div>
      </AuthShell>
    );
  }

  const isInvite = link.type === "invite";
  return (
    <AuthShell
      title={isInvite ? "Accept your invitation" : "Finish setting up your account"}
      description="Welcome to Complex Admin."
    >
      <div className="flex flex-col gap-5">
        <p className="text-center text-sm text-fg-muted">
          Continue to set your password and finish setting up your account.
        </p>
        <button
          type="button"
          onClick={handleContinue}
          disabled={phase === "working"}
          className={authPrimaryButton}
        >
          {phase === "working" ? "Continuing…" : "Continue"}
        </button>
      </div>
    </AuthShell>
  );
}

"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { parseAuthParams } from "@/lib/auth/auth-link";

/**
 * Supabase reports some link failures (e.g. an expired or already-used invite)
 * in the URL FRAGMENT (#error=access_denied&error_code=otp_expired…), which
 * the server never sees. This renders nothing; on mount it
 *
 *  1. reads the fragment,
 *  2. removes it from the address bar immediately (it may carry error text,
 *     and, for old-style links, session tokens that this app never uses),
 *  3. and, only if there was something to report, navigates to /auth/error
 *     with an allow-listed `reason`.
 *
 * Nothing from the fragment is displayed or trusted: it can only select one
 * of a fixed set of static messages. It is not proof of identity and never
 * establishes a session.
 */
export function AuthFragmentRedirect() {
  const router = useRouter();

  useEffect(() => {
    const hash = window.location.hash;
    if (!hash || hash === "#") return;

    const parsed = parseAuthParams(hash);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);

    if (parsed.kind === "empty") return;
    const reason = parsed.kind === "error" ? parsed.reason : "invalid";
    router.replace(`/auth/error?reason=${reason}`);
  }, [router]);

  return null;
}

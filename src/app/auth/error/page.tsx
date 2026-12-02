import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { AuthErrorCard } from "@/components/auth/AuthErrorCard";
import { AuthFragmentRedirect } from "@/components/auth/AuthFragmentRedirect";
import { isAuthErrorReason } from "@/lib/auth/auth-link";

export const metadata: Metadata = { title: "Sign-in link problem · Complex Admin", robots: { index: false } };

/**
 * Public (no session required) and also reachable while signed in. The only
 * input is `reason`, and it can only ever select one of a fixed set of static
 * messages; anything else falls back to the generic "invalid" copy.
 */
export default async function AuthErrorPage({ searchParams }: PageProps<"/auth/error">) {
  const params = await searchParams;
  const raw = Array.isArray(params.reason) ? params.reason[0] : params.reason;
  const reason = isAuthErrorReason(raw) ? raw : "invalid";

  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  return (
    <>
      {/* Reads, allow-lists and strips any error Supabase put in the URL fragment. */}
      <AuthFragmentRedirect />
      <AuthErrorCard reason={reason} signedIn={signedIn} />
    </>
  );
}

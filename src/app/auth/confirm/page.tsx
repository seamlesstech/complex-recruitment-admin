import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ConfirmEmailLink } from "@/components/auth/ConfirmEmailLink";
import { parseAuthParams } from "@/lib/auth/auth-link";

export const metadata: Metadata = { title: "Continue · Complex Admin", robots: { index: false } };

/**
 * Landing page for invitation and password-setup emails.
 *
 * The preferred link carries the one-time token in the URL fragment
 * (/auth/confirm#token_hash=…&type=…), which is never sent to the server and
 * so never appears in request logs. This server render therefore normally sees
 * no query parameters, and it never consumes a token: that only happens when
 * the recipient presses "Continue" (see ConfirmEmailLink).
 *
 * Tolerance for the query-string form (token_hash / type as query parameters,
 * e.g. an email template or mail client that does not preserve fragments):
 * strictly validated here and moved into the fragment with a redirect, so the
 * same explicit-click flow applies. Unexpected parameters are rejected.
 */
export default async function ConfirmPage({ searchParams }: PageProps<"/auth/confirm">) {
  const params = await searchParams;

  if (Object.keys(params).length > 0) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (Array.isArray(value)) {
        for (const item of value) query.append(key, item);
      } else if (value !== undefined) {
        query.append(key, value);
      }
    }
    const parsed = parseAuthParams(query.toString());
    if (parsed.kind === "token") {
      const fragment = new URLSearchParams({ token_hash: parsed.tokenHash, type: parsed.type }).toString();
      redirect(`/auth/confirm#${fragment}`);
    }
    redirect(`/auth/error?reason=${parsed.kind === "error" ? parsed.reason : "invalid"}`);
  }

  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const email = typeof data?.claims?.email === "string" ? data.claims.email : null;
  // A verified session exists but its claims carry no email: still treat as signed in.
  const signedInEmail = data?.claims?.sub ? (email ?? "your current account") : null;

  return <ConfirmEmailLink signedInEmail={signedInEmail} />;
}

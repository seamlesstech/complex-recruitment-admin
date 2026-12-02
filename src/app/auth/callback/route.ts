import { NextResponse } from "next/server";
import { parseAuthParams } from "@/lib/auth/auth-link";

/**
 * Compatibility landing route for older Supabase email links and for any
 * Supabase redirect that still targets /auth/callback. It deliberately does
 * NOT establish a session or consume anything:
 *
 * - A valid-looking `token_hash` + `type` (the shape earlier invitations used)
 *   is forwarded to /auth/confirm in the URL FRAGMENT, where the invitee must
 *   press an explicit button before the one-time token is used. A bare GET
 *   (an email scanner, a link preview) therefore cannot burn the invitation,
 *   and the token leaves the query string so it is not repeated in later
 *   request logs.
 * - Supabase reporting an error in the query (`error_code=…`) goes to the
 *   branded /auth/error page with an allow-listed reason.
 * - Anything else (no parameters, a PKCE `code`, unexpected parameters) goes to
 *   /auth/error as an invalid link. It must never fall through to the
 *   dashboard: that is what used to hide expired-invitation errors.
 *
 * Errors Supabase puts in a URL *fragment* are invisible to the server. They
 * survive these redirects and are read, allow-listed and stripped by the
 * client on /auth/error.
 *
 * Hosted verification links (/auth/v1/verify?...) are verified by Supabase
 * itself on that GET and redirect here with a session in the fragment. This
 * app never accepts a session handed over in a URL, so such a visit ends on
 * the "invalid" page; the invitee then asks an administrator to resend, which
 * issues a link of the supported kind.
 */
export function GET(request: Request) {
  const url = new URL(request.url);
  const parsed = parseAuthParams(url.search);

  if (parsed.kind === "token") {
    const target = new URL("/auth/confirm", url.origin);
    target.hash = new URLSearchParams({ token_hash: parsed.tokenHash, type: parsed.type }).toString();
    return NextResponse.redirect(target);
  }

  const reason = parsed.kind === "error" ? parsed.reason : "invalid";
  const target = new URL("/auth/error", url.origin);
  target.searchParams.set("reason", reason);
  return NextResponse.redirect(target);
}

import type { NextConfig } from "next";

// Pages that handle sign-in, invitations or password setup. They may carry or
// receive one-time tokens, so they must never be cached or leak their URL
// (and anything in it) through the Referer header, and must not be framed
// (the confirmation page has a consequential button).
const sensitiveAuthHeaders = [
  { key: "Cache-Control", value: "no-store, max-age=0" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

const nextConfig: NextConfig = {
  // Development-terminal logging only (production never logs these). By default
  // `next dev` prints every Server Function call WITH its arguments, which would
  // put passwords (set-password, change-password) and one-time token hashes
  // (/auth/confirm) in the terminal and in any captured dev logs. Switch that
  // off, and also skip request lines for the auth routes, whose URLs can carry a
  // legacy query-string token.
  logging: {
    serverFunctions: false,
    incomingRequests: { ignore: [/^\/(auth|invite|login)(\/|\?|$)/] },
  },
  async headers() {
    return [
      { source: "/auth/:path*", headers: sensitiveAuthHeaders },
      { source: "/invite/:path*", headers: sensitiveAuthHeaders },
      { source: "/login", headers: sensitiveAuthHeaders },
    ];
  },
};

export default nextConfig;

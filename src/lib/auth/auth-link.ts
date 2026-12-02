/**
 * Pure helpers for Supabase Auth email links and the errors Supabase hands
 * back to the browser. Deliberately dependency-free (no server-only, no
 * framework imports) so the same rules run in the server, in client
 * components and in the node:test suite.
 *
 * Nothing here treats a URL parameter or fragment as proof of identity. The
 * only things these helpers ever produce are (a) a syntactically valid
 * one-time token hash to hand to Supabase's verifyOtp(), which is the actual
 * authority on whether it is genuine, and (b) a fixed, allow-listed reason
 * string that selects which static error copy to show.
 */

/** The only reasons /auth/error will ever render. Anything else is "invalid". */
export const AUTH_ERROR_REASONS = [
  "invalid",
  "inactive",
  "already_active",
  "rate_limited",
  "unknown",
] as const;

export type AuthErrorReason = (typeof AUTH_ERROR_REASONS)[number];

export function isAuthErrorReason(value: unknown): value is AuthErrorReason {
  return typeof value === "string" && (AUTH_ERROR_REASONS as readonly string[]).includes(value);
}

/** Email-link types this app will ever verify. Never taken on trust beyond this list. */
export type EmailLinkType = "invite" | "recovery";

export function isEmailLinkType(value: unknown): value is EmailLinkType {
  return value === "invite" || value === "recovery";
}

// Supabase token hashes are hex/base64url-ish strings. This is a shape check
// only (reject whitespace, quotes, path tricks, absurd lengths); whether the
// token is real is for Supabase to decide.
const TOKEN_HASH_PATTERN = /^[A-Za-z0-9_-]{16,200}$/;

export function isTokenHashShape(value: unknown): value is string {
  return typeof value === "string" && TOKEN_HASH_PATTERN.test(value);
}

/**
 * Maps a Supabase Auth error (status and/or error_code) to an allow-listed
 * reason. Supabase returns the same otp_expired error for an expired link and
 * for one that was already used (or never existed), so those are all just
 * "invalid" here: the UI never claims to know which.
 */
export function reasonFromProviderError(code?: string | null, status?: number | null): AuthErrorReason {
  const normalised = (code ?? "").toLowerCase();
  if (
    status === 429 ||
    normalised === "over_request_rate_limit" ||
    normalised === "over_email_send_rate_limit"
  ) {
    return "rate_limited";
  }
  if (normalised === "user_banned") {
    return "inactive";
  }
  if (
    normalised === "otp_expired" ||
    normalised === "access_denied" ||
    normalised === "otp_disabled" ||
    normalised === "flow_state_not_found" ||
    normalised === "flow_state_expired" ||
    normalised === "validation_failed" ||
    normalised === "bad_oauth_callback" ||
    normalised === "bad_json"
  ) {
    return "invalid";
  }
  if (status === 401 || status === 403 || status === 404 || status === 410 || status === 422) {
    return "invalid";
  }
  return "unknown";
}

export type ParsedAuthParams =
  /** A well-formed one-time token ready to be handed to verifyOtp() on an explicit user action. */
  | { kind: "token"; tokenHash: string; type: EmailLinkType }
  /** Supabase reported an error (the redirect carries it in the query or fragment). */
  | { kind: "error"; reason: AuthErrorReason }
  /** Present but unusable: unexpected parameters, session tokens, a PKCE code, a bad token shape. */
  | { kind: "invalid" }
  /** Nothing relevant present. */
  | { kind: "empty" };

const ERROR_KEYS = ["error", "error_code", "error_description"];
const SESSION_KEYS = ["access_token", "refresh_token", "provider_token", "provider_refresh_token", "code"];

/**
 * Parses a URL fragment ("#a=b") or query string ("?a=b") into the single
 * thing this app is willing to act on.
 *
 * Strictness is the point: a token link must carry exactly token_hash and
 * type. Extra parameters, session tokens in a fragment (implicit-flow
 * leftovers), or a PKCE `code` are all rejected rather than used.
 */
export function parseAuthParams(raw: string): ParsedAuthParams {
  const trimmed = raw.replace(/^[#?]/, "");
  if (trimmed === "") return { kind: "empty" };

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(trimmed);
  } catch {
    return { kind: "invalid" };
  }

  const keys = new Set<string>();
  for (const key of params.keys()) keys.add(key);
  if (keys.size === 0) return { kind: "empty" };

  const hasError = ERROR_KEYS.some((key) => keys.has(key));
  if (hasError) {
    return { kind: "error", reason: reasonFromProviderError(params.get("error_code"), null) };
  }

  if (SESSION_KEYS.some((key) => keys.has(key))) {
    return { kind: "invalid" };
  }

  if (keys.has("token_hash") || keys.has("type")) {
    const exactlyExpected = keys.size === 2 && keys.has("token_hash") && keys.has("type");
    const tokenHash = params.get("token_hash");
    const type = params.get("type");
    // getAll guards against duplicated keys smuggling a second value.
    const duplicated = params.getAll("token_hash").length > 1 || params.getAll("type").length > 1;
    if (!exactlyExpected || duplicated || !isTokenHashShape(tokenHash) || !isEmailLinkType(type)) {
      return { kind: "invalid" };
    }
    return { kind: "token", tokenHash, type };
  }

  return { kind: "invalid" };
}

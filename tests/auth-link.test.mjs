import test from "node:test";
import assert from "node:assert/strict";
import {
  parseAuthParams,
  reasonFromProviderError,
  isAuthErrorReason,
  isTokenHashShape,
} from "../src/lib/auth/auth-link.ts";

const TOKEN = "a".repeat(56);

test("a well-formed token link parses to a token", () => {
  assert.deepEqual(parseAuthParams(`#token_hash=${TOKEN}&type=invite`), {
    kind: "token",
    tokenHash: TOKEN,
    type: "invite",
  });
  assert.equal(parseAuthParams(`?token_hash=${TOKEN}&type=recovery`).kind, "token");
});

test("unexpected parameters are rejected, not ignored", () => {
  assert.equal(parseAuthParams(`#token_hash=${TOKEN}&type=invite&next=https://evil.example`).kind, "invalid");
  assert.equal(parseAuthParams(`#token_hash=${TOKEN}&type=invite&redirect_to=/x`).kind, "invalid");
});

test("only invite and recovery types are accepted", () => {
  for (const type of ["signup", "magiclink", "email_change", "email", "INVITE", "", "invite,recovery"]) {
    assert.equal(parseAuthParams(`#token_hash=${TOKEN}&type=${type}`).kind, "invalid", type);
  }
});

test("malformed or hostile token shapes are rejected", () => {
  for (const bad of ["short", "x".repeat(300), "a b c d e f g h i j k l m", "../../etc/passwd", `${TOKEN}"><script>`, "%00".repeat(20)]) {
    assert.equal(isTokenHashShape(bad), false, bad);
    assert.equal(parseAuthParams(`#token_hash=${encodeURIComponent(bad)}&type=invite`).kind, "invalid");
  }
});

test("duplicate keys cannot smuggle a second value", () => {
  assert.equal(parseAuthParams(`#token_hash=${TOKEN}&token_hash=${"b".repeat(56)}&type=invite`).kind, "invalid");
  assert.equal(parseAuthParams(`#token_hash=${TOKEN}&type=invite&type=recovery`).kind, "invalid");
});

test("session tokens or a PKCE code in a URL are never accepted", () => {
  assert.equal(parseAuthParams("#access_token=abc&refresh_token=def&type=recovery").kind, "invalid");
  assert.equal(parseAuthParams("?code=abc123").kind, "invalid");
  assert.equal(parseAuthParams(`#token_hash=${TOKEN}&type=invite&access_token=abc`).kind, "invalid");
});

test("Supabase error fragments map to allow-listed reasons", () => {
  const expired = parseAuthParams("#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired");
  assert.deepEqual(expired, { kind: "error", reason: "invalid" });
  assert.deepEqual(parseAuthParams("#error=server_error&error_code=unexpected_failure"), { kind: "error", reason: "unknown" });
  assert.deepEqual(parseAuthParams("#error=access_denied&error_code=over_request_rate_limit"), { kind: "error", reason: "rate_limited" });
});

test("error descriptions are never surfaced", () => {
  const parsed = parseAuthParams("#error=access_denied&error_code=otp_expired&error_description=SECRET+DETAIL");
  assert.equal(JSON.stringify(parsed).includes("SECRET"), false);
});

test("empty and unrelated input", () => {
  assert.equal(parseAuthParams("").kind, "empty");
  assert.equal(parseAuthParams("#").kind, "empty");
  assert.equal(parseAuthParams("#foo=bar").kind, "invalid");
});

test("provider errors are not all treated as expired invitations", () => {
  assert.equal(reasonFromProviderError("otp_expired", 403), "invalid");
  assert.equal(reasonFromProviderError("over_email_send_rate_limit", 429), "rate_limited");
  assert.equal(reasonFromProviderError("user_banned", 400), "inactive");
  assert.equal(reasonFromProviderError("unexpected_failure", 500), "unknown");
  assert.equal(reasonFromProviderError(undefined, undefined), "unknown");
});

test("reasons are an allow-list", () => {
  assert.equal(isAuthErrorReason("invalid"), true);
  assert.equal(isAuthErrorReason("<script>"), false);
  assert.equal(isAuthErrorReason(undefined), false);
});

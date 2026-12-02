import test from "node:test";
import assert from "node:assert/strict";
import { planResend, classifyProviderFailure, RESEND_COOLDOWN_SECONDS } from "../src/lib/team/resend-plan.ts";
import { runResend } from "../src/lib/team/resend.ts";

const ID = "11111111-1111-4111-8111-111111111111";
const NOW = Date.parse("2026-12-02T12:00:00Z");
const ago = (seconds) => new Date(NOW - seconds * 1000).toISOString();

const profile = (over = {}) => ({ id: ID, email: "member@example.com", status: "invited", ...over });
const unconfirmed = (over = {}) => ({
  id: ID,
  email: "member@example.com",
  invited_at: ago(86400 * 30),
  confirmation_sent_at: ago(86400 * 30),
  email_confirmed_at: null,
  ...over,
});
const confirmed = (over = {}) => unconfirmed({ email_confirmed_at: ago(86400 * 30), ...over });

// ---- plan ----------------------------------------------------------------

test("never-opened or expired invite (unconfirmed Auth user) -> invite resend", () => {
  assert.deepEqual(planResend({ profile: profile(), authUser: unconfirmed(), now: NOW }), { kind: "invite" });
});

test("confirmed but still Invited (incomplete onboarding) -> password-setup link", () => {
  assert.deepEqual(planResend({ profile: profile(), authUser: confirmed(), now: NOW }), { kind: "recovery" });
});

test("Active and Disabled accounts are refused", () => {
  assert.deepEqual(planResend({ profile: profile({ status: "active" }), authUser: confirmed(), now: NOW }), { kind: "refuse", reason: "already_active" });
  assert.deepEqual(planResend({ profile: profile({ status: "disabled" }), authUser: confirmed(), now: NOW }), { kind: "refuse", reason: "disabled" });
  assert.deepEqual(planResend({ profile: profile(), authUser: unconfirmed({ banned_until: "2027-01-01T00:00:00Z" }), now: NOW }), { kind: "refuse", reason: "disabled" });
});

test("missing profile or Auth user, and mismatches, are refused", () => {
  assert.equal(planResend({ profile: null, authUser: confirmed(), now: NOW }).reason, "not_found");
  assert.equal(planResend({ profile: profile(), authUser: null, now: NOW }).reason, "inconsistent");
  assert.equal(planResend({ profile: profile(), authUser: confirmed({ id: "22222222-2222-4222-8222-222222222222" }), now: NOW }).reason, "inconsistent");
  assert.equal(planResend({ profile: profile(), authUser: confirmed({ email: "other@example.com" }), now: NOW }).reason, "inconsistent");
});

test("a confirmed account with no invitation provenance is NOT recovered", () => {
  assert.deepEqual(planResend({ profile: profile(), authUser: confirmed({ invited_at: null }), now: NOW }), { kind: "refuse", reason: "inconsistent" });
});

test("cooldown is derived from the provider's timestamps", () => {
  const recent = planResend({ profile: profile(), authUser: unconfirmed({ confirmation_sent_at: ago(10) }), now: NOW });
  assert.deepEqual(recent, { kind: "refuse", reason: "cooldown", retryAfterSeconds: RESEND_COOLDOWN_SECONDS - 10 });
  const recentRecovery = planResend({ profile: profile(), authUser: confirmed({ recovery_sent_at: ago(59) }), now: NOW });
  assert.equal(recentRecovery.reason, "cooldown");
  assert.equal(planResend({ profile: profile(), authUser: unconfirmed({ confirmation_sent_at: ago(61) }), now: NOW }).kind, "invite");
});

test("a timestamp slightly in the future (clock skew) still yields a bounded wait", () => {
  const result = planResend({ profile: profile(), authUser: unconfirmed({ confirmation_sent_at: ago(-5) }), now: NOW });
  assert.equal(result.reason, "cooldown");
  assert.ok(result.retryAfterSeconds <= RESEND_COOLDOWN_SECONDS);
});

test("provider failures are classified", () => {
  assert.equal(classifyProviderFailure({ status: 422, code: "email_exists" }), "email_exists");
  assert.equal(classifyProviderFailure({ status: 429, code: "over_email_send_rate_limit" }), "rate_limited");
  assert.equal(classifyProviderFailure({ status: 500, code: "unexpected_failure" }), "send_failed");
  assert.equal(classifyProviderFailure({ status: 400 }), "other");
  assert.equal(classifyProviderFailure(null), "other");
});

// ---- orchestration ---------------------------------------------------------

function deps(over = {}) {
  const calls = { invite: 0, recovery: 0, logs: [] };
  return {
    calls,
    deps: {
      loadProfile: async () => profile(),
      loadAuthUser: async () => unconfirmed(),
      sendInvite: async () => { calls.invite++; return null; },
      sendRecovery: async () => { calls.recovery++; return null; },
      now: () => NOW,
      log: (e) => calls.logs.push(e),
      ...over,
    },
  };
}

test("unconfirmed account: invites, reports success, starts the cooldown", async () => {
  const { deps: d, calls } = deps();
  const result = await runResend(d, ID, new Set());
  assert.deepEqual(result, { ok: true, cooldownSeconds: RESEND_COOLDOWN_SECONDS });
  assert.equal(calls.invite, 1);
  assert.equal(calls.recovery, 0);
});

test("confirmed-but-Invited account: sends a password-setup link, never an invite", async () => {
  const { deps: d, calls } = deps({ loadAuthUser: async () => confirmed() });
  const result = await runResend(d, ID, new Set());
  assert.equal(result.ok, true);
  assert.equal(calls.recovery, 1);
  assert.equal(calls.invite, 0);
});

test("refusals never contact the provider", async () => {
  for (const [p, a] of [
    [profile({ status: "active" }), confirmed()],
    [profile({ status: "disabled" }), confirmed()],
    [profile(), unconfirmed({ confirmation_sent_at: ago(5) })],
    [profile(), null],
  ]) {
    const { deps: d, calls } = deps({ loadProfile: async () => p, loadAuthUser: async () => a });
    const result = await runResend(d, ID, new Set());
    assert.equal(result.ok, false);
    assert.equal(calls.invite + calls.recovery, 0);
  }
});

test("cooldown refusal reports the wait", async () => {
  const { deps: d } = deps({ loadAuthUser: async () => unconfirmed({ confirmation_sent_at: ago(20) }) });
  const result = await runResend(d, ID, new Set());
  assert.equal(result.ok, false);
  assert.equal(result.retryAfterSeconds, 40);
  assert.match(result.error, /40 seconds/);
});

test("provider rate limit -> actionable message, no success", async () => {
  const { deps: d } = deps({ sendInvite: async () => ({ status: 429, code: "over_email_send_rate_limit" }) });
  const result = await runResend(d, ID, new Set());
  assert.equal(result.ok, false);
  assert.match(result.error, /Too many emails/);
});

test("SMTP / send failure -> clear failure, never success, no provider text leaked", async () => {
  const { deps: d } = deps({ sendInvite: async () => ({ status: 500, code: "unexpected_failure", message: "SMTP password rejected smtp.gmail.com" }) });
  const result = await runResend(d, ID, new Set());
  assert.equal(result.ok, false);
  assert.match(result.error, /could not be sent/);
  assert.equal(result.error.includes("smtp"), false);
});

test("a recovery send failure is reported the same way", async () => {
  const { deps: d } = deps({ loadAuthUser: async () => confirmed(), sendRecovery: async () => ({ status: 500 }) });
  const result = await runResend(d, ID, new Set());
  assert.equal(result.ok, false);
  assert.match(result.error, /could not be sent/);
});

test("race: confirmed between read and send -> falls back to a password-setup link", async () => {
  let reads = 0;
  const { deps: d, calls } = deps({
    loadAuthUser: async () => (reads++ === 0 ? unconfirmed() : confirmed()),
    sendInvite: async () => ({ status: 422, code: "email_exists" }),
  });
  const result = await runResend(d, ID, new Set());
  assert.equal(result.ok, true);
  assert.equal(calls.recovery, 1);
});

test("race fallback still requires invitation provenance", async () => {
  let reads = 0;
  const { deps: d, calls } = deps({
    loadAuthUser: async () => (reads++ === 0 ? unconfirmed() : confirmed({ invited_at: null })),
    sendInvite: async () => ({ status: 422, code: "email_exists" }),
  });
  const result = await runResend(d, ID, new Set());
  assert.equal(result.ok, false);
  assert.equal(calls.recovery, 0);
});

test("concurrent resends for the same member send exactly one email", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const { deps: d, calls } = deps({ sendInvite: async () => { calls.invite++; await gate; return null; } });
  const lock = new Set();
  const first = runResend(d, ID, lock);
  await new Promise((r) => setImmediate(r));
  const second = await runResend(d, ID, lock);
  assert.equal(second.ok, false);
  assert.match(second.error, /already in progress/);
  release();
  assert.equal((await first).ok, true);
  assert.equal(calls.invite, 1);
  assert.equal(lock.size, 0, "lock released");
});

test("the lock is released after a provider failure", async () => {
  const lock = new Set();
  const { deps: d } = deps({ sendInvite: async () => ({ status: 500 }) });
  await runResend(d, ID, lock);
  assert.equal(lock.size, 0);
});

test("a malformed id is rejected without any lookup", async () => {
  let loaded = false;
  const { deps: d } = deps({ loadProfile: async () => { loaded = true; return profile(); } });
  const result = await runResend(d, "not-a-uuid'; drop table profiles;--", new Set());
  assert.equal(result.ok, false);
  assert.equal(loaded, false);
});

test("resend never writes a profile: the dependency surface has no write", async () => {
  const { deps: d } = deps();
  assert.deepEqual(Object.keys(d).sort(), ["loadAuthUser", "loadProfile", "log", "now", "sendInvite", "sendRecovery"]);
});

test("logs are sanitised: no email, no token", async () => {
  const { deps: d, calls } = deps({ sendInvite: async () => ({ status: 500, code: "unexpected_failure" }) });
  await runResend(d, ID, new Set());
  const text = JSON.stringify(calls.logs);
  assert.equal(text.includes("@"), false);
  assert.equal(text.includes(ID), false, "only a short tag, not the full id");
  assert.ok(calls.logs.length > 0);
});

import test from "node:test";
import assert from "node:assert/strict";
import { runAcceptLink } from "../src/lib/auth/accept-link.ts";
import { runCompleteInvitation } from "../src/lib/auth/complete-invitation.ts";

const USER = "11111111-1111-4111-8111-111111111111";
const TOKEN = "a".repeat(56);

function make(over = {}) {
  const s = { verify: 0, signOut: 0, assess: 0, logs: [] };
  return {
    s,
    deps: {
      hasExistingSession: async () => false,
      verifyOtp: async () => { s.verify++; return { userId: USER, error: null }; },
      assess: async () => { s.assess++; return { ok: true }; },
      signOutLocal: async () => { s.signOut++; },
      log: (e) => s.logs.push(e),
      ...over,
    },
  };
}

test("scanner / preview behaviour: validation alone never consumes anything", async () => {
  const { deps, s } = make();
  // The page's GET never calls runAcceptLink at all; here we prove bad input is rejected before Supabase.
  for (const input of [{ tokenHash: "x", type: "invite" }, { tokenHash: TOKEN, type: "magiclink" }, { tokenHash: undefined, type: undefined }, { tokenHash: { $ne: 1 }, type: "invite" }]) {
    assert.deepEqual(await runAcceptLink(deps, input), { ok: false, reason: "invalid" });
  }
  assert.equal(s.verify, 0);
});

test("an existing session blocks consumption and is left untouched", async () => {
  const { deps, s } = make({ hasExistingSession: async () => true });
  assert.deepEqual(await runAcceptLink(deps, { tokenHash: TOKEN, type: "invite" }), { ok: false, reason: "signed_in" });
  assert.equal(s.verify, 0, "token not consumed");
  assert.equal(s.signOut, 0, "existing session not signed out");
});

test("happy path verifies once and passes the eligibility check", async () => {
  const { deps, s } = make();
  assert.deepEqual(await runAcceptLink(deps, { tokenHash: TOKEN, type: "recovery" }), { ok: true });
  assert.equal(s.verify, 1);
  assert.equal(s.signOut, 0);
});

test("expired or consumed link: allow-listed reason, no raw error", async () => {
  const { deps } = make({ verifyOtp: async () => ({ userId: null, error: { status: 403, code: "otp_expired" } }) });
  const result = await runAcceptLink(deps, { tokenHash: TOKEN, type: "invite" });
  assert.deepEqual(result, { ok: false, reason: "invalid" });
});

test("provider rate limit and outage map to distinct, honest reasons", async () => {
  const limited = make({ verifyOtp: async () => ({ userId: null, error: { status: 429, code: "over_request_rate_limit" } }) });
  assert.equal((await runAcceptLink(limited.deps, { tokenHash: TOKEN, type: "invite" })).reason, "rate_limited");
  const down = make({ verifyOtp: async () => ({ userId: null, error: { status: 500, code: "unexpected_failure" } }) });
  assert.equal((await runAcceptLink(down.deps, { tokenHash: TOKEN, type: "invite" })).reason, "unknown");
});

test("verified session for an ineligible account is ended immediately", async () => {
  for (const [denial, reason] of [["already_active", "already_active"], ["inactive", "inactive"], ["not_invited", "invalid"]]) {
    const { deps, s } = make({ assess: async () => ({ ok: false, denial }) });
    assert.deepEqual(await runAcceptLink(deps, { tokenHash: TOKEN, type: "recovery" }), { ok: false, reason });
    assert.equal(s.signOut, 1, denial);
  }
});

test("an active account opening a recovery link is told so, not sent to the dashboard", async () => {
  const { deps, s } = make({ assess: async () => ({ ok: false, denial: "already_active" }) });
  const result = await runAcceptLink(deps, { tokenHash: TOKEN, type: "recovery" });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "already_active");
  assert.equal(s.signOut, 1);
});

test("logs contain no token", async () => {
  const { deps, s } = make({ verifyOtp: async () => ({ userId: null, error: { status: 403, code: "otp_expired" } }) });
  await runAcceptLink(deps, { tokenHash: TOKEN, type: "invite" });
  assert.equal(JSON.stringify(s.logs).includes(TOKEN), false);
});

// ---- completing onboarding -------------------------------------------------

function complete(over = {}) {
  const s = { updated: 0, activated: [], order: [] };
  return {
    s,
    deps: {
      getSessionUserId: async () => USER,
      assess: async () => { s.order.push("assess"); return { ok: true }; },
      validatePassword: () => null,
      updatePassword: async () => { s.order.push("updatePassword"); s.updated++; return true; },
      activate: async (id) => { s.order.push("activate"); s.activated.push(id); return { activated: true, failed: false }; },
      log: () => {},
      ...over,
    },
  };
}

test("eligibility is checked BEFORE the password is touched, then activation", async () => {
  const { deps, s } = complete();
  assert.deepEqual(await runCompleteInvitation(deps, "Str0ng!Passw0rd", "Str0ng!Passw0rd"), { ok: true });
  assert.deepEqual(s.order, ["assess", "updatePassword", "activate"]);
  assert.deepEqual(s.activated, [USER], "activates the session user only");
});

test("an uninvited / forged account cannot set a password or activate", async () => {
  const { deps, s } = complete({ assess: async () => ({ ok: false, denial: "not_invited" }) });
  const result = await runCompleteInvitation(deps, "Str0ng!Passw0rd", "Str0ng!Passw0rd");
  assert.equal(result.ok, false);
  assert.equal(s.updated, 0);
  assert.equal(s.activated.length, 0);
});

test("a disabled account cannot reactivate itself", async () => {
  const { deps, s } = complete({ assess: async () => ({ ok: false, denial: "inactive" }) });
  assert.equal((await runCompleteInvitation(deps, "Str0ng!Passw0rd", "Str0ng!Passw0rd")).ok, false);
  assert.equal(s.updated + s.activated.length, 0);
});

test("no session -> nothing happens", async () => {
  const { deps, s } = complete({ getSessionUserId: async () => null });
  assert.equal((await runCompleteInvitation(deps, "Str0ng!Passw0rd", "Str0ng!Passw0rd")).ok, false);
  assert.equal(s.order.length, 0);
});

test("mismatched or weak passwords change nothing", async () => {
  const mismatch = complete();
  assert.equal((await runCompleteInvitation(mismatch.deps, "a", "b")).ok, false);
  assert.equal(mismatch.s.updated, 0);
  const weak = complete({ validatePassword: () => "too weak" });
  assert.equal((await runCompleteInvitation(weak.deps, "x", "x")).ok, false);
  assert.equal(weak.s.updated, 0);
});

test("activation that matches no Invited row is reported, not silently ok", async () => {
  const { deps } = complete({ activate: async () => ({ activated: false, failed: false }) });
  assert.equal((await runCompleteInvitation(deps, "Str0ng!Passw0rd", "Str0ng!Passw0rd")).ok, false);
});

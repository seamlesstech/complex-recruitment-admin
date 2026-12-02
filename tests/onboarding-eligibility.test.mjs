import test from "node:test";
import assert from "node:assert/strict";
import { assessOnboarding, denialToReason } from "../src/lib/auth/onboarding-eligibility.ts";

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const NOW = Date.parse("2026-12-02T12:00:00Z");

const profile = (over = {}) => ({ id: ID, email: "new.person@example.com", status: "invited", ...over });
const authUser = (over = {}) => ({
  id: ID,
  email: "new.person@example.com",
  invited_at: "2026-12-02T11:30:00Z",
  email_confirmed_at: "2026-12-02T11:45:00Z",
  banned_until: null,
  ...over,
});
const assess = (over = {}) =>
  assessOnboarding({ sessionUserId: ID, profile: profile(), authUser: authUser(), now: NOW, ...over });

test("a genuinely invited, verified, Invited account is eligible", () => {
  assert.deepEqual(assess(), { ok: true });
});

test("an Invited profile alone is NOT sufficient: no invitation provenance", () => {
  // The self-registration scenario: an Auth user nobody invited has an Invited profile (handle_new_user).
  for (const invited_at of [null, undefined, "", "not-a-date"]) {
    assert.deepEqual(assess({ authUser: authUser({ invited_at }) }), { ok: false, denial: "not_invited" });
  }
});

test("user-editable metadata can never establish provenance", () => {
  const forged = authUser({ invited_at: null, user_metadata: { invited_at: "2026-01-01", invited: true, role: "super_admin" }, app_metadata: {} });
  assert.deepEqual(assess({ authUser: forged }), { ok: false, denial: "not_invited" });
});

test("unverified email is refused", () => {
  assert.deepEqual(assess({ authUser: authUser({ email_confirmed_at: null }) }), { ok: false, denial: "unverified" });
});

test("Active accounts cannot go through onboarding again", () => {
  const result = assess({ profile: profile({ status: "active" }) });
  assert.deepEqual(result, { ok: false, denial: "already_active" });
  assert.equal(denialToReason(result.denial), "already_active");
});

test("Disabled accounts cannot be onboarded or reactivated", () => {
  const result = assess({ profile: profile({ status: "disabled" }) });
  assert.deepEqual(result, { ok: false, denial: "inactive" });
  assert.equal(denialToReason(result.denial), "inactive");
});

test("banned Auth users are refused, an expired ban is not", () => {
  assert.deepEqual(assess({ authUser: authUser({ banned_until: "2027-01-01T00:00:00Z" }) }), { ok: false, denial: "banned" });
  assert.deepEqual(assess({ authUser: authUser({ banned_until: "2026-01-01T00:00:00Z" }) }), { ok: true });
});

test("a session for another user cannot complete someone else's onboarding", () => {
  assert.deepEqual(assess({ sessionUserId: OTHER }), { ok: false, denial: "mismatch" });
  assert.deepEqual(assess({ profile: profile({ id: OTHER }) }), { ok: false, denial: "mismatch" });
  assert.deepEqual(assess({ authUser: authUser({ id: OTHER }) }), { ok: false, denial: "mismatch" });
});

test("profile and Auth emails must agree", () => {
  assert.deepEqual(assess({ authUser: authUser({ email: "someone.else@example.com" }) }), { ok: false, denial: "mismatch" });
  assert.deepEqual(assess({ authUser: authUser({ email: "NEW.Person@Example.com" }) }), { ok: true });
});

test("missing pieces fail closed", () => {
  assert.equal(assess({ sessionUserId: null }).ok, false);
  assert.deepEqual(assess({ profile: null }), { ok: false, denial: "no_profile" });
  assert.deepEqual(assess({ authUser: null }), { ok: false, denial: "no_auth_user" });
});

test("denials never leak which check failed beyond a fixed reason", () => {
  for (const d of ["no_profile", "no_auth_user", "mismatch", "not_invited", "unverified"]) {
    assert.equal(denialToReason(d), "invalid");
  }
});

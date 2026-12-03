import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  validateCandidateUpdateInput,
  interpretCandidateUpdate,
  CANDIDATE_DENIED_OR_MISSING,
  CANDIDATE_NOT_FOUND,
} from "../src/lib/candidates/update-result.ts";

// Phase 5A, F-9: a candidate save is only reported once exactly one row was updated.

const ID = "00000000-0000-4000-8000-000000000c01";
const OWNER = "00000000-0000-4000-8000-0000000000a3";

test("success only when the update matched exactly one row", () => {
  assert.deepEqual(interpretCandidateUpdate(null, [{ id: ID }]), { ok: true });
});
test("an RLS-filtered update (no error, zero rows) is NOT a success", () => {
  assert.deepEqual(interpretCandidateUpdate(null, []), { ok: false, error: CANDIDATE_DENIED_OR_MISSING });
});
test("null / undefined data is NOT a success", () => {
  assert.equal(interpretCandidateUpdate(null, null).ok, false);
  assert.equal(interpretCandidateUpdate(undefined, undefined).ok, false);
});
test("more than one matched row is NOT a success (defence in depth)", () => {
  assert.equal(interpretCandidateUpdate(null, [{ id: 1 }, { id: 2 }]).ok, false);
});
test("42501 maps to a permission message without database detail", () => {
  const r = interpretCandidateUpdate({ code: "42501", message: "new row violates row-level security policy for table \"candidates\"" }, null);
  assert.equal(r.ok, false);
  assert.match(r.error, /permission/);
  assert.doesNotMatch(r.error, /row-level|candidates"|policy/);
});
test("23503 (unknown owner) maps to a friendly message", () => {
  assert.deepEqual(interpretCandidateUpdate({ code: "23503" }, null), { ok: false, error: "The selected owner could not be found." });
});
test("any other error is generic and leaks nothing", () => {
  const r = interpretCandidateUpdate({ code: "XX000", message: "secret internal detail" }, null);
  assert.deepEqual(r, { ok: false, error: "Could not save changes. Please try again." });
});
test("an error wins over data", () => {
  assert.equal(interpretCandidateUpdate({ code: "XX000" }, [{ id: ID }]).ok, false);
});

test("input validation: accepts valid input and null owner", () => {
  assert.deepEqual(validateCandidateUpdateInput(ID, "Available", OWNER), { ok: true });
  assert.deepEqual(validateCandidateUpdateInput(ID, "Available", null), { ok: true });
});
test("input validation: rejects bad candidate id, availability and owner", () => {
  assert.deepEqual(validateCandidateUpdateInput("nope", "Available", null), { ok: false, error: CANDIDATE_NOT_FOUND });
  assert.deepEqual(validateCandidateUpdateInput(undefined, "Available", null), { ok: false, error: CANDIDATE_NOT_FOUND });
  assert.equal(validateCandidateUpdateInput(ID, "constructor", null).ok, false, "prototype keys are not valid availabilities");
  assert.equal(validateCandidateUpdateInput(ID, "__proto__", null).ok, false);
  assert.equal(validateCandidateUpdateInput(ID, 5, null).ok, false);
  assert.equal(validateCandidateUpdateInput(ID, "Available", "not-a-uuid").ok, false);
  assert.equal(validateCandidateUpdateInput(ID, "Available", undefined).ok, false);
});

test("the mutation really asks for the row back and routes through the interpreter", () => {
  const src = readFileSync(new URL("../src/lib/candidates/queries.ts", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("export async function updateCandidateAvailabilityAndOwner"));
  const body = fn.slice(0, fn.indexOf("\n}\n") + 3);
  assert.match(body, /\.select\("id"\)/);
  assert.match(body, /interpretCandidateUpdate\(/);
  assert.doesNotMatch(body, /return \{ ok: true \}/, "must not report success unconditionally");
});

// Phase 5B: friendly wording for the database's assignment rules (no rule names or SQL leak through).
import { assignmentRuleMessage, OWNER_NOT_ELIGIBLE_MESSAGE, CLAIM_INELIGIBLE_MESSAGE } from "../src/lib/team/assignment-errors.ts";

test("an ineligible assignee (inactive account or Viewer) gets a clear message on a candidate save", () => {
  const r = interpretCandidateUpdate({ code: "23514", message: "owner_not_eligible" }, null);
  assert.deepEqual(r, { ok: false, error: OWNER_NOT_ELIGIBLE_MESSAGE });
});
test("assignment rule messages are recognised only for their own code and rule", () => {
  assert.equal(assignmentRuleMessage({ code: "23514", message: "owner_not_eligible" }), OWNER_NOT_ELIGIBLE_MESSAGE);
  assert.equal(assignmentRuleMessage({ code: "42501", message: "application_claim_ineligible" }), CLAIM_INELIGIBLE_MESSAGE);
  assert.equal(assignmentRuleMessage({ code: "42501", message: "new row violates row-level security policy" }), null);
  assert.equal(assignmentRuleMessage({ code: "23514", message: "some other check" }), null);
  assert.equal(assignmentRuleMessage(null), null);
  assert.ok(!/owner_not_eligible|application_claim|42501|policy/i.test(OWNER_NOT_ELIGIBLE_MESSAGE + CLAIM_INELIGIBLE_MESSAGE));
});

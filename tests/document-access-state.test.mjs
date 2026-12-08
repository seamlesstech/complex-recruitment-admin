import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveCandidateDocumentsAccess,
  resolveApplicationDocumentsAccess,
  showsVersionHistory,
  emptyDocumentsMessage,
} from "../src/lib/documents/access-state.ts";

// Phase 5B: the Documents card must tell "nothing uploaded" apart from "not yours to see" without
// revealing counts, filenames or metadata of hidden documents. (Presentation only: RLS decides.)

const ME = "00000000-0000-4000-8000-0000000000a3";
const OTHER = "00000000-0000-4000-8000-0000000000a4";

test("admin tier: full access on candidates and applications, regardless of owner", () => {
  for (const role of ["super_admin", "admin_manager"]) {
    for (const owner of [null, ME, OTHER]) {
      assert.deepEqual(resolveCandidateDocumentsAccess({ role, profileId: ME, candidateOwnerId: owner }), { level: "full" });
      assert.deepEqual(
        resolveApplicationDocumentsAccess({ role, profileId: ME, applicationOwnerId: owner, candidateOwnerId: owner }),
        { level: "full" },
      );
    }
  }
});

test("recruiter who owns the candidate: full access", () => {
  assert.deepEqual(resolveCandidateDocumentsAccess({ role: "recruiter", profileId: ME, candidateOwnerId: ME }), { level: "full" });
  assert.deepEqual(
    resolveApplicationDocumentsAccess({ role: "recruiter", profileId: ME, applicationOwnerId: OTHER, candidateOwnerId: ME }),
    { level: "full" },
  );
});

test("recruiter on someone else's candidate: limited, and not flagged as claimable", () => {
  assert.deepEqual(resolveCandidateDocumentsAccess({ role: "recruiter", profileId: ME, candidateOwnerId: OTHER }), { level: "limited", unassigned: false });
});

test("recruiter on an unassigned candidate: limited, flagged so the claim workflow can be suggested", () => {
  assert.deepEqual(resolveCandidateDocumentsAccess({ role: "recruiter", profileId: ME, candidateOwnerId: null }), { level: "limited", unassigned: true });
});

test("application page: an assigned application without candidate ownership is limited (exact version only)", () => {
  assert.deepEqual(
    resolveApplicationDocumentsAccess({ role: "recruiter", profileId: ME, applicationOwnerId: ME, candidateOwnerId: OTHER }),
    { level: "limited", unassigned: false },
  );
  // Phase 5D: no claim hint when the Phase 5B rule would refuse the claim (candidate assigned to someone else).
  assert.deepEqual(
    resolveApplicationDocumentsAccess({ role: "recruiter", profileId: ME, applicationOwnerId: null, candidateOwnerId: OTHER }),
    { level: "limited", unassigned: false },
  );
  assert.deepEqual(
    resolveApplicationDocumentsAccess({ role: "recruiter", profileId: ME, applicationOwnerId: null, candidateOwnerId: null }),
    { level: "limited", unassigned: true },
  );
});

test("viewer, missing role and missing profile: no document access at all", () => {
  assert.deepEqual(resolveCandidateDocumentsAccess({ role: "viewer", profileId: ME, candidateOwnerId: ME }), { level: "none" });
  assert.deepEqual(resolveCandidateDocumentsAccess({ role: null, profileId: null, candidateOwnerId: null }), { level: "none" });
  assert.deepEqual(resolveApplicationDocumentsAccess({ role: undefined, profileId: ME, applicationOwnerId: ME, candidateOwnerId: ME }), { level: "none" });
});

test("a recruiter never gets full access through a null owner match (null owner is not 'me')", () => {
  assert.notEqual(resolveCandidateDocumentsAccess({ role: "recruiter", profileId: null, candidateOwnerId: null }).level, "full");
});

test("version history is shown only with full access", () => {
  assert.equal(showsVersionHistory({ level: "full" }), true);
  assert.equal(showsVersionHistory({ level: "limited", unassigned: false }), false);
  assert.equal(showsVersionHistory({ level: "none" }), false);
});

test("empty-state wording: distinct for none / limited / full, and identical for every limited reason except the claim hint", () => {
  const full = emptyDocumentsMessage({ level: "full" });
  const none = emptyDocumentsMessage({ level: "none" });
  const elsewhere = emptyDocumentsMessage({ level: "limited", unassigned: false });
  const unassigned = emptyDocumentsMessage({ level: "limited", unassigned: true });
  assert.equal(new Set([full, none, elsewhere, unassigned]).size, 4);
  assert.match(full, /No documents on file/);
  assert.match(none, /not available for your role/);
  assert.match(unassigned, /at the top of this record/);
  assert.match(elsewhere, /assigned recruiter and administrators/);
});

test("restricted wording never claims documents exist, never counts or names them", () => {
  for (const access of [{ level: "limited", unassigned: false }, { level: "limited", unassigned: true }, { level: "none" }]) {
    const text = emptyDocumentsMessage(access);
    assert.doesNotMatch(text, /\d/, "no counts");
    assert.doesNotMatch(text, /\.(pdf|docx?)|cv\b/i, "no filenames or document kinds");
    assert.doesNotMatch(text, /hidden|restricted documents|there (are|is) \w+ document|exists?\b|\bfound\b/i);
    assert.doesNotMatch(text, /documents? (is|are) (hidden|restricted|available but)/i);
  }
});

test("the empty-state wording is the same text whether or not hidden documents exist (the function takes no document data at all)", () => {
  assert.equal(emptyDocumentsMessage.length, 1, "takes only the access state: nothing about the documents can influence it");
});

import { candidateDocumentContext, applicationDocumentContext } from "../src/lib/documents/context-labels.ts";

test("full access shows version numbering and current/superseded standing", () => {
  assert.equal(
    candidateDocumentContext({ version: 2, isCurrent: false, uploaded: "1 Jan 2026", showHistory: true }),
    "Version 2 · Superseded · Uploaded 1 Jan 2026",
  );
  assert.equal(
    applicationDocumentContext({ linkedAt: "1 Jan 2026, 10:00", numbering: { version: 1, total: 3 }, isCurrent: false, showHistory: true }),
    "Submitted with this application 1 Jan 2026, 10:00 · Version 1 of 3 · Since superseded on the candidate profile",
  );
});

test("limited access shows neither numbering nor standing, so it cannot reveal that other versions exist", () => {
  const c = candidateDocumentContext({ version: 3, isCurrent: false, uploaded: "1 Jan 2026", showHistory: false });
  const a = applicationDocumentContext({ linkedAt: "1 Jan 2026, 10:00", numbering: { version: 1, total: 3 }, isCurrent: false, showHistory: false });
  assert.equal(c, "Uploaded 1 Jan 2026");
  assert.equal(a, "Submitted with this application 1 Jan 2026, 10:00");
  for (const text of [c, a]) assert.doesNotMatch(text, /version|superseded|current|\bof\b \d/i);
});

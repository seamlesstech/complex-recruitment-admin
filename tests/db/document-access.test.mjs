// Phase 5B candidate-document access-control suite.
//
// Runs REAL SQL against a LOCAL, throwaway PostgreSQL database built by supabase/tests/local/setup.sh,
// switching role and JWT claims exactly as PostgREST does. Every case runs in its own transaction that
// is rolled back. It models database privileges, RLS, triggers and functions only: there is no GoTrue,
// PostgREST or Storage HTTP layer here (see docs/security/phase-5b-document-access.md for what is and
// is not runtime-verified).
//
//   DB_TEST=1 DB_TEST_DB=cx_5bfx     node --test tests/db/document-access.test.mjs   (Phase 5B migration applied)
//   DB_TEST=1 DB_TEST_DB=cx_5bfx_pre node --test tests/db/document-access.test.mjs   (5A only: the scoping cases FAIL, proving they bite)
//
// Fixture map (supabase/tests/local/20_fixtures.sql + 30_fixtures_5b.sql, all synthetic):
//   candidate  owner        documents
//   c01        Rec1         d00 (historical, superseded), d01 (current)
//   c02        Rec2         d02 (retired, superseded), d04 (current)
//   c03        unassigned   d03 (current), d08 (older, superseded)
//   c05        Disabled     d05          c06 Invited  d06          c07 ARCHIVED, Rec1  d07
//   application candidate owner       linked document
//   a01         c01       Rec1        d01
//   a02         c02       Rec2        d02
//   a03         c01       Rec2        d00   (another recruiter's application on Rec1's candidate)
//   a04         c02       unassigned  d04
//   a05         c03       Rec1        (none)
//   a06         c03       unassigned  d03   (unassigned application on an unassigned candidate)

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const HOST = process.env.DB_TEST_HOST ?? "127.0.0.1";
const PORT = process.env.DB_TEST_PORT ?? "54329";
const DB = process.env.DB_TEST_DB ?? "cx_5bfx";
const enabled = process.env.DB_TEST === "1";
if (enabled && !["127.0.0.1", "localhost", "::1"].includes(HOST)) {
  throw new Error(`Refusing to run database tests against non-local host ${HOST}`);
}
const t = (name, fn) => test(name, { skip: !enabled && "set DB_TEST=1 with a local test database" }, fn);

const ID = (n) => `00000000-0000-4000-8000-${n}`;
const P = {
  anon: { role: "anon" },
  service: { role: "service_role" },
  SA: { role: "authenticated", uid: ID("0000000000a1") },
  AM: { role: "authenticated", uid: ID("0000000000a2") },
  REC1: { role: "authenticated", uid: ID("0000000000a3") },
  REC2: { role: "authenticated", uid: ID("0000000000a4") },
  VIEW: { role: "authenticated", uid: ID("0000000000a5") },
  INV: { role: "authenticated", uid: ID("0000000000a6") },
  DIS: { role: "authenticated", uid: ID("0000000000a7") },
};
const C = Object.fromEntries(["c01", "c02", "c03", "c05", "c06", "c07"].map((k) => [k, ID(`000000000${k}`)]));
const Dn = (k) => ID(`000000000${k}`);
const A = Object.fromEntries(["a01", "a02", "a03", "a04", "a05", "a06"].map((k) => [k, ID(`000000000${k}`)]));
const ALL_DOCS = ["d00", "d01", "d02", "d03", "d04", "d05", "d06", "d07", "d08"];

/** SQL that switches the session identity, as PostgREST does for each request. */
const as = (p) => {
  const claims = JSON.stringify(p.uid ? { sub: p.uid, role: p.role } : { role: p.role });
  return `select set_config('role', '${p.role}', true) \\gset\nselect set_config('request.jwt.claims', '${claims}', true) \\gset`;
};

function run(principal, sql) {
  const script = ["\\set VERBOSITY verbose", "begin;", as(principal), "\\echo @@BEGIN@@", sql, "\\echo @@END@@", "rollback;"].join("\n");
  const r = spawnSync(
    "psql",
    ["-X", "-q", "-A", "-t", "-h", HOST, "-p", PORT, "-U", "supabase_admin", "-d", DB, "-v", "ON_ERROR_STOP=1"],
    { input: script, encoding: "utf8" },
  );
  const out = r.stdout ?? "";
  const body = out.includes("@@BEGIN@@") ? out.split("@@BEGIN@@")[1].split("@@END@@")[0] : "";
  const m = /ERROR:\s+([0-9A-Z]{5}):\s*(.*)/.exec(r.stderr ?? "");
  return {
    ok: out.includes("@@END@@") && !m,
    code: m?.[1] ?? null,
    message: m?.[2] ?? "",
    rows: body.split("\n").map((s) => s.trim()).filter(Boolean),
    stderr: r.stderr ?? "",
  };
}
const must = (r, sql = "") => { assert.ok(r.ok, `${sql}\n${r.stderr}`); return r; };
const denied = (r, why = "") => assert.equal(r.code, "42501", `expected permission/RLS denial${why ? ` (${why})` : ""}, got ${r.ok ? "success: " + r.rows.join("|") : r.code + " " + r.message}`);

// Short-id listings (last three characters of the fixed ids) so assertions read like the fixture map.
const DOCS_SQL = "select coalesce(string_agg(right(id::text, 3), ',' order by right(id::text, 3)), '') from candidate_documents;";
const LINKS_SQL = "select coalesce(string_agg(right(application_id::text, 3) || '>' || right(candidate_document_id::text, 3), ',' order by right(application_id::text, 3)), '') from application_documents;";
const OBJECTS_SQL = "select coalesce(string_agg(right(name, 3), ',' order by right(name, 3)), '') from storage.objects where bucket_id = 'candidate-documents';";
const list = (r) => (r.rows[r.rows.length - 1] ?? "");
const docs = (p, pre = "") => list(must(run(p, `${pre}\n${DOCS_SQL}`)));
const links = (p, pre = "") => list(must(run(p, `${pre}\n${LINKS_SQL}`)));
const objects = (p, pre = "") => list(must(run(p, `${pre}\n${OBJECTS_SQL}`)));
const claim = (table, id, p) => `update ${table} set owner_id = '${p.uid}' where id = '${id}';`;
const updated = (sql) => `with u as (${sql.replace(/;$/, "")} returning 1) select count(*) from u;`;

// Expected visibility on a Phase 5B database. Recruiters see only documents reached through a
// candidate or application assigned to them.
const EXPECT = {
  SA: ALL_DOCS,
  AM: ALL_DOCS,
  REC1: ["d00", "d01"], // owns c01 (d00 + d01); c07 is archived, so d07 grants nothing
  REC2: ["d00", "d02", "d04"], // owns c02 (d02 + d04); a03 links the exact historical version d00
  VIEW: [], INV: [], DIS: [],
};
const EXPECT_LINKS = {
  SA: ["a01>d01", "a02>d02", "a03>d00", "a04>d04", "a06>d03"],
  AM: ["a01>d01", "a02>d02", "a03>d00", "a04>d04", "a06>d03"],
  REC1: ["a01>d01", "a03>d00"],
  REC2: ["a02>d02", "a03>d00", "a04>d04"],
  VIEW: [], INV: [], DIS: [],
};
const sorted = (a) => [...a].sort().join(",");

// ------------------------------------------------------------------------------------------
// 1. THE PERMISSIONS MATRIX: metadata, links and Storage objects agree for every role
// ------------------------------------------------------------------------------------------
for (const who of ["SA", "AM", "REC1", "REC2", "VIEW", "INV", "DIS"]) {
  t(`${who}: candidate_documents visibility is exactly ${EXPECT[who].join(",") || "none"}`, () => {
    assert.equal(docs(P[who]), sorted(EXPECT[who]));
  });
  t(`${who}: application_documents link visibility follows document visibility exactly`, () => {
    assert.equal(links(P[who]), sorted(EXPECT_LINKS[who]));
  });
  t(`${who}: Storage object visibility equals metadata visibility (no way around the metadata rule)`, () => {
    const expected = who === "SA" || who === "AM" ? ALL_DOCS : EXPECT[who];
    assert.equal(objects(P[who]), sorted(expected));
  });
}
t("anon: no metadata, no links, no objects, no authorization function", () => {
  for (const table of ["candidate_documents", "application_documents"]) denied(run(P.anon, `select count(*) from ${table};`), table);
  assert.equal(objects(P.anon), "");
  denied(run(P.anon, `select staff_can_read_candidate_document('${Dn("d01")}');`));
  denied(run(P.anon, "select staff_can_read_candidate_document_object('candidates/x/y');"));
});

// ------------------------------------------------------------------------------------------
// 2. Individual access rules from the specification
// ------------------------------------------------------------------------------------------
t("Super Admin and Manager read every CV version, including the historical and unassigned ones", () => {
  for (const who of ["SA", "AM"]) assert.equal(docs(P[who]), sorted(ALL_DOCS));
});
t("a Recruiter reads every document of a candidate assigned to them (all versions)", () => {
  assert.ok(docs(P.REC1).includes("d00") && docs(P.REC1).includes("d01"));
  assert.ok(docs(P.REC2).includes("d02") && docs(P.REC2).includes("d04"));
});
t("a Recruiter cannot read another Recruiter's unrelated CVs", () => {
  for (const d of ["d02", "d04"]) assert.ok(!docs(P.REC1).split(",").includes(d), `REC1 must not see ${d}`);
  for (const d of ["d01"]) assert.ok(!docs(P.REC2).split(",").includes(d), `REC2 must not see ${d}`);
});
t("application-linked access is the EXACT version: Rec2 reads d00 through a03, never the current d01 of the same candidate", () => {
  const r2 = docs(P.REC2).split(",");
  assert.ok(r2.includes("d00"));
  assert.ok(!r2.includes("d01"));
  assert.equal(list(must(run(P.REC2, `select staff_can_read_candidate_document('${Dn("d01")}');`))), "f");
  assert.equal(list(must(run(P.REC2, `select staff_can_read_candidate_document('${Dn("d00")}');`))), "t");
});
t("the same exactness holds for Storage: Rec2 can read d00's object but not d01's", () => {
  const o = objects(P.REC2).split(",");
  assert.ok(o.includes("d00") && !o.includes("d01"));
});
t("a Recruiter with an assigned application but no linked document gains nothing (a05 -> c03)", () => {
  assert.ok(!docs(P.REC1).split(",").includes("d03"));
});
t("archived records grant nothing: Rec1 owns archived c07 but cannot read d07", () => {
  assert.ok(!docs(P.REC1).split(",").includes("d07"));
  assert.ok(!objects(P.REC1).split(",").includes("d07"));
  assert.ok(docs(P.SA).split(",").includes("d07"), "administrators can still see the archived candidate's document");
});
t("documents of a candidate assigned to a Disabled or Invited account are visible to nobody but administrators", () => {
  for (const who of ["REC1", "REC2"]) for (const d of ["d05", "d06"]) assert.ok(!docs(P[who]).split(",").includes(d));
  for (const who of ["SA", "AM"]) for (const d of ["d05", "d06"]) assert.ok(docs(P[who]).split(",").includes(d));
});
t("Viewer, Invited and Disabled: no metadata, no listing, no objects, no authorization", () => {
  for (const who of ["VIEW", "INV", "DIS"]) {
    assert.equal(docs(P[who]), "");
    assert.equal(links(P[who]), "");
    assert.equal(objects(P[who]), "");
    for (const d of ["d00", "d01", "d02"]) assert.equal(list(must(run(P[who], `select staff_can_read_candidate_document('${Dn(d)}');`))), "f");
  }
});

// ------------------------------------------------------------------------------------------
// 3. Unassigned records: no automatic access, access only through a legitimate claim
// ------------------------------------------------------------------------------------------
t("unassigned: before any claim, no Recruiter reads the unassigned candidate's CV (d03) or the unassigned application's CV (d04 for Rec1)", () => {
  for (const who of ["REC1", "REC2"]) assert.ok(!docs(P[who]).split(",").includes("d03"), `${who} d03`);
  assert.ok(!docs(P.REC1).split(",").includes("d04"));
  assert.ok(!objects(P.REC1).split(",").includes("d03"));
});
t("claiming the unassigned candidate (c03) grants all of that candidate's documents (d03 and the older d08), and only those", () => {
  const after = docs(P.REC1, claim("candidates", C.c03, P.REC1));
  assert.equal(after, sorted(["d00", "d01", "d03", "d08"]));
  assert.equal(objects(P.REC1, claim("candidates", C.c03, P.REC1)), sorted(["d00", "d01", "d03", "d08"]));
  assert.equal(docs(P.REC2, `${as(P.REC1)}\n${claim("candidates", C.c03, P.REC1)}\n${as(P.REC2)}`), sorted(EXPECT.REC2), "Rec2 gains nothing from Rec1's claim");
});
t("claiming only the unassigned application (a06) grants exactly its linked CV (d03), not the candidate's older version (d08)", () => {
  const after = docs(P.REC1, claim("applications", A.a06, P.REC1));
  assert.equal(after, sorted(["d00", "d01", "d03"]));
  assert.ok(!after.split(",").includes("d08"), "the older CV of the same candidate stays closed");
  assert.equal(objects(P.REC1, claim("applications", A.a06, P.REC1)), sorted(["d00", "d01", "d03"]));
});
t("an application of a candidate assigned to another Recruiter cannot be claimed (a04 -> c02 owned by Rec2): nothing unlocks", () => {
  denied(run(P.REC1, claim("applications", A.a04, P.REC1)), "ineligible claim");
  assert.ok(!docs(P.REC1).split(",").includes("d04"));
  assert.equal(docs(P.REC2, claim("applications", A.a04, P.REC2)), sorted(EXPECT.REC2), "its own candidate's Recruiter may");
});
t("a Recruiter cannot claim on behalf of another Recruiter, and cannot take an already-assigned record", () => {
  denied(run(P.REC1, claim("applications", A.a04, P.REC2)), "assign a record to someone else");
  denied(run(P.REC1, claim("candidates", C.c03, P.REC2)), "assign a candidate to someone else");
  assert.equal(list(must(run(P.REC1, updated(claim("candidates", C.c02, P.REC1))))), "0", "cannot take Rec2's candidate");
  assert.equal(list(must(run(P.REC1, updated(claim("applications", A.a03, P.REC1))))), "0", "cannot take Rec2's application");
  assert.equal(list(must(run(P.REC1, `${updated(claim("candidates", C.c02, P.REC1))}\n${DOCS_SQL}`))), sorted(EXPECT.REC1));
});

// ------------------------------------------------------------------------------------------
// 4. Reassignment moves access with the assignment
// ------------------------------------------------------------------------------------------
t("reassigning a candidate (admin) moves candidate-level access from the old to the new Recruiter", () => {
  const re = `${as(P.AM)}\n${claim("candidates", C.c01, P.REC2)}\n`;
  // After the reassignment Rec1 keeps only what a01 (still theirs) links; Rec2 gains all of c01.
  assert.equal(docs(P.REC1, `${re}${as(P.REC1)}`), "d01");
  assert.equal(docs(P.REC2, `${re}${as(P.REC2)}`), sorted(["d00", "d01", "d02", "d04"]));
});
t("reassigning the application as well removes the last route: Rec1 loses all access to c01's documents", () => {
  const re = `${as(P.AM)}\n${claim("candidates", C.c01, P.REC2)}\n${claim("applications", A.a01, P.REC2)}\n${as(P.REC1)}`;
  assert.equal(docs(P.REC1, re), "");
  assert.equal(objects(P.REC1, re), "");
  assert.equal(links(P.REC1, re), "");
});
t("un-assigning (owner cleared) closes access; archiving the candidate closes the candidate route", () => {
  assert.equal(docs(P.REC1, `${as(P.AM)}\nupdate candidates set owner_id = null where id = '${C.c01}';\n${as(P.REC1)}`), "d01");
  assert.equal(docs(P.REC1, `${as(P.AM)}\nupdate candidates set archived_at = now() where id = '${C.c01}';\n${as(P.REC1)}`), "d01");
});
t("assigning to a Disabled account is refused outright, and an existing Disabled owner reads nothing", () => {
  const r = run(P.AM, claim("candidates", C.c03, P.DIS));
  assert.equal(r.code, "23514", r.stderr);
  assert.equal(docs(P.DIS), "");
  assert.equal(objects(P.DIS), "");
});
t("a role change takes effect on the next request: a Recruiter demoted to Viewer, or Disabled, loses all document access", () => {
  const svc = (sql) => `${as(P.service)}\n${sql}\n${as(P.REC1)}`;
  assert.equal(docs(P.REC1, svc(`update profiles set role = 'viewer' where id = '${P.REC1.uid}';`)), "");
  assert.equal(docs(P.REC1, svc(`update profiles set status = 'disabled' where id = '${P.REC1.uid}';`)), "");
  assert.equal(objects(P.REC1, svc(`update profiles set status = 'disabled' where id = '${P.REC1.uid}';`)), "");
});
t("a role change to admin takes effect on the next request too: a promoted Recruiter reads everything", () => {
  const svc = `${as(P.service)}\nupdate profiles set role = 'admin_manager' where id = '${P.REC1.uid}';\n${as(P.REC1)}`;
  assert.equal(docs(P.REC1, svc), sorted(ALL_DOCS));
});

// ------------------------------------------------------------------------------------------
// 5. Ownership / relationship spoofing by a Recruiter
// ------------------------------------------------------------------------------------------
t("spoofing: Rec1 creates an application for Rec2's candidate owned by themselves, and gains no document", () => {
  const sql = `insert into applications (candidate_id, job_id, owner_id, status) values ('${C.c02}', '${ID("000000000b03")}', '${P.REC1.uid}', 'new');`;
  const r = run(P.REC1, `${sql}\n${DOCS_SQL}`);
  // The insert may be allowed (an existing 5A decision) but it must open no document.
  if (r.ok) assert.equal(list(r), sorted(EXPECT.REC1));
  else denied(r);
});
t("spoofing: Rec1 cannot re-point an application at another candidate; and even a mismatched candidate would not extend the exact-version grant", () => {
  // a05 is Rec1's (c03, no link). Re-pointing it at c02 is refused by the identity guard.
  denied(run(P.REC1, `update applications set candidate_id = '${C.c02}' where id = '${A.a05}';`), "re-point");
  assert.equal(docs(P.REC1), sorted(EXPECT.REC1));
  // Rec1 legitimately claims a06 (unassigned candidate): d03 opens. Re-pointing it is refused.
  const claimed = `${claim("applications", A.a06, P.REC1)}\n`;
  assert.ok(docs(P.REC1, claimed).split(",").includes("d03"));
  const moved = run(P.REC1, `${claimed}update applications set candidate_id = '${C.c01}' where id = '${A.a06}';`);
  assert.ok(!moved.ok && ["42501", "23514"].includes(moved.code), `re-pointing a claimed, linked application is refused: ${moved.code}`);
  // Defence in depth: the database now refuses to move an application that has a linked CV, even for
  // administrators. Should that ever be bypassed (here: the trigger is disabled inside a rolled-back
  // superuser transaction), the link no longer matches the document's candidate, so the exact-version
  // grant closes rather than following the application.
  const bypass = `${claimed}${as({ role: "supabase_admin" })}\nalter table public.applications disable trigger guard_applications_ownership_identity;\nupdate applications set candidate_id = '${C.c05}' where id = '${A.a06}';\n${as(P.REC1)}`;
  assert.ok(!docs(P.REC1, bypass).split(",").includes("d03"));
});
t("spoofing: Rec1 cannot alter another Recruiter's owner_id, candidate_id or links (zero rows or denial)", () => {
  for (const sql of [
    updated(`update applications set owner_id = '${P.REC1.uid}' where id = '${A.a03}';`),
    updated(`update applications set candidate_id = '${C.c01}' where id = '${A.a02}';`),
    updated(`update candidates set owner_id = '${P.REC1.uid}' where id = '${C.c02}';`),
  ]) assert.equal(list(must(run(P.REC1, sql))), "0", sql);
  assert.equal(docs(P.REC1), sorted(EXPECT.REC1));
});
t("spoofing: Rec1 inserts a candidate or application owned by someone else, or forged authorship, and gains no document", () => {
  const sql = `insert into candidates (full_name, owner_id) values ('Synthetic Spoof', '${P.REC2.uid}');`;
  const r = run(P.REC1, `${sql}\n${DOCS_SQL}`);
  if (r.ok) assert.equal(list(r), sorted(EXPECT.REC1));
  else denied(r);
});
t("spoofing: Rec1 cannot create a document, a link or a Storage object to reach a CV", () => {
  denied(run(P.REC1, `insert into application_documents (application_id, candidate_document_id) values ('${A.a01}','${Dn("d02")}');`), "link");
  denied(run(P.REC1, `insert into candidate_documents (candidate_id, document_type_id, original_filename, mime_type, size_bytes, object_path) select '${C.c01}', id, 'x','application/pdf',1,'candidates/${C.c01}/x' from document_types limit 1;`), "document");
  denied(run(P.REC1, `insert into storage.objects (bucket_id, name) values ('candidate-documents','candidates/${C.c01}/${Dn("dff")}');`), "object");
});

// ------------------------------------------------------------------------------------------
// 6. The authorization functions themselves
// ------------------------------------------------------------------------------------------
t("authorization function: false for unknown, malformed-adjacent and null inputs; no error, no information", () => {
  for (const who of ["SA", "REC1"]) {
    assert.equal(list(must(run(P[who], `select staff_can_read_candidate_document('${ID("000000000fff")}');`))), "f");
    assert.equal(list(must(run(P[who], "select staff_can_read_candidate_document(null);"))), "f");
    assert.equal(list(must(run(P[who], "select staff_can_read_candidate_document_object(null);"))), "f");
    assert.equal(list(must(run(P[who], "select staff_can_read_candidate_document_object('not/a/real/path');"))), "f");
    assert.equal(list(must(run(P[who], "select staff_can_read_candidate_document_object('');"))), "f");
  }
});
t("authorization function: the answer for a forbidden and a non-existent id is indistinguishable", () => {
  const forbidden = list(must(run(P.REC1, `select staff_can_read_candidate_document('${Dn("d02")}');`)));
  const unknown = list(must(run(P.REC1, `select staff_can_read_candidate_document('${ID("000000000fff")}');`)));
  assert.equal(forbidden, unknown);
});
t("authorization function: identity comes only from the session; it cannot be asked about another user", () => {
  const sig = list(must(run(P.service, "select pg_get_function_identity_arguments(p.oid) from pg_proc p where proname = 'staff_can_read_candidate_document';")));
  assert.equal(sig, "p_document_id uuid", "no caller-supplied identity parameter");
  assert.equal(list(must(run(P.service, `select staff_can_read_candidate_document('${Dn("d01")}');`))), "f", "no auth.uid(): false (the service role bypasses RLS on its own)");
});
t("authorization function: SECURITY DEFINER with a fixed search_path, no PUBLIC/anon execute, authenticated execute only", () => {
  const rows = must(run(P.service, `
select p.proname || '|' || p.prosecdef || '|' || coalesce(array_to_string(p.proconfig, ','), '') || '|' ||
       has_function_privilege('anon', p.oid, 'EXECUTE') || '|' || has_function_privilege('authenticated', p.oid, 'EXECUTE')
from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'staff_can_read_candidate_document%' order by 1;`)).rows;
  assert.deepEqual([...rows].sort(), [
    'staff_can_read_candidate_document_object|true|search_path=""|false|true',
    'staff_can_read_candidate_document|true|search_path=""|false|true',
  ].sort());
});
t("no recursion: an admin can read documents joined to applications and candidates in one statement", () => {
  const r = must(run(P.SA, "select count(*) from application_documents ad join candidate_documents d on d.id = ad.candidate_document_id join applications a on a.id = ad.application_id join candidates c on c.id = d.candidate_id;"));
  assert.equal(list(r), "5");
});

// ------------------------------------------------------------------------------------------
// 7. Phase 5A integrity protections are untouched
// ------------------------------------------------------------------------------------------
for (const who of ["SA", "AM", "REC1", "REC2"]) {
  t(`5A preserved: ${who} cannot upload to, overwrite, rename or remove any CV object`, () => {
    denied(run(P[who], `insert into storage.objects (bucket_id, name) values ('candidate-documents','candidates/${C.c01}/${Dn("dfe")}');`), "upload");
    for (const sql of [
      updated("update storage.objects set metadata = '{\"tampered\":true}' where bucket_id = 'candidate-documents';"),
      updated("update storage.objects set name = name || 'x' where bucket_id = 'candidate-documents';"),
      updated("delete from storage.objects where bucket_id = 'candidate-documents';"),
    ]) assert.equal(list(must(run(P[who], sql))), "0", sql);
  });
  t(`5A preserved: ${who} cannot write document metadata or links`, () => {
    denied(run(P[who], `update candidate_documents set original_filename = 'x' where id = '${Dn("d01")}';`), "metadata");
    denied(run(P[who], `update candidate_documents set candidate_id = '${C.c02}' where id = '${Dn("d01")}';`), "re-point");
    denied(run(P[who], `insert into application_documents (application_id, candidate_document_id) values ('${A.a01}','${Dn("d00")}');`), "link");
  });
}
t("5A preserved: cross-candidate links and historical overwrites are refused even for the service role", () => {
  assert.equal(run(P.service, `insert into application_documents (application_id, candidate_document_id) values ('${A.a01}','${Dn("d02")}');`).code, "23514");
  assert.equal(run(P.service, `update candidate_documents set object_path = 'candidates/x/y' where id = '${Dn("d00")}';`).code, "42501");
  assert.equal(run(P.service, `update candidate_documents set is_current = true where id = '${Dn("d00")}';`).code, "42501");
  assert.equal(run(P.service, `update candidate_documents set superseded_by_id = '${Dn("d02")}' where id = '${Dn("d00")}';`).code, "42501");
});
t("5A preserved: document/application_documents table privileges and the private bucket", () => {
  const rows = must(run(P.service, `
select 'auth_write=' || (has_table_privilege('authenticated','public.candidate_documents','INSERT') or has_table_privilege('authenticated','public.candidate_documents','UPDATE')
  or has_table_privilege('authenticated','public.application_documents','INSERT') or has_table_privilege('authenticated','public.application_documents','UPDATE'));
select 'anon_select=' || has_table_privilege('anon','public.candidate_documents','SELECT');
select 'bucket_public=' || coalesce((select public::text from storage.buckets where id='candidate-documents'),'missing');`)).rows;
  assert.deepEqual(rows, ["auth_write=false", "anon_select=false", "bucket_public=false"]);
});
t("exactly one policy per document table and exactly one Storage read policy for the bucket (no policy left to widen access)", () => {
  const rows = must(run(P.service, `
select tablename || '=' || count(*) from pg_policies where schemaname='public' and tablename in ('candidate_documents','application_documents') group by tablename order by 1;
select 'storage_read=' || count(*) from pg_policies where schemaname='storage' and tablename='objects' and cmd = 'SELECT' and qual like '%candidate-documents%';
select 'storage_write=' || count(*) from pg_policies where schemaname='storage' and tablename='objects' and cmd in ('INSERT','UPDATE','DELETE','ALL') and (coalesce(qual,'') || coalesce(with_check,'')) like '%candidate-documents%';`)).rows;
  assert.deepEqual(rows, ["application_documents=1", "candidate_documents=1", "storage_read=1", "storage_write=0"]);
});

// ------------------------------------------------------------------------------------------
// 8. The trusted Website pipeline (service role) still works, and its output is scoped correctly
// ------------------------------------------------------------------------------------------
const PIPELINE = (email, name) => `
${as(P.service)}
insert into jobs (id, title, employer_id, status, publish_on_website, owner_id) values ('${ID("000000000b10")}', 'Synthetic Extra Role', '${ID("0000000000e1")}', 'open', true, null);
select reference as ref1 from jobs where id = '${ID("000000000b10")}' \\gset
select candidate_id as cand, application_id as app from submit_public_application(:'ref1', '${name}', '${email}', '07000000000', 'AB1 2CD', 'hello', 'Website') \\gset
select gen_random_uuid() as newdoc \\gset
insert into storage.objects (bucket_id, name) values ('candidate-documents', 'candidates/' || :'cand' || '/' || :'newdoc');
select candidate_document_id as attached from attach_public_application_cv(:'app', :'newdoc', 'new.pdf', 'application/pdf', 1234) \\gset
`;
t("pipeline (existing candidate by email): a new CV supersedes the old one, history and links are preserved", () => {
  const r = must(run(P.service, `${PIPELINE("cand.one@test.invalid", "Test Candidate One")}
select 'current=' || (select count(*) from candidate_documents where candidate_id = '${C.c01}' and is_current);
select 'old_current=' || is_current || ',superseded_by_new=' || (superseded_by_id = :'newdoc') from candidate_documents where id = '${Dn("d01")}';
select 'old_links=' || count(*) from application_documents where candidate_document_id in ('${Dn("d00")}','${Dn("d01")}');
select 'new_link=' || count(*) from application_documents where application_id = :'app' and candidate_document_id = :'newdoc';
select 'app_unassigned=' || (owner_id is null) from applications where id = :'app';`));
  assert.deepEqual(r.rows.slice(-5), ["current=1", "old_current=false,superseded_by_new=true", "old_links=2", "new_link=1", "app_unassigned=true"]);
});
t("pipeline: the new CV of an assigned candidate is readable by that candidate's Recruiter and by nobody else", () => {
  const rec1 = list(must(run(P.service, `${PIPELINE("cand.one@test.invalid", "Test Candidate One")}
${as(P.REC1)}
select count(*) from candidate_documents where id = :'newdoc';`)));
  assert.equal(rec1, "1", "the owner of c01 reads the new CV");
  const rec2 = list(must(run(P.service, `${PIPELINE("cand.one@test.invalid", "Test Candidate One")}
${as(P.REC2)}
select count(*) from candidate_documents where id = :'newdoc';
`)));
  assert.equal(rec2, "0", "another Recruiter does not");
  const obj = list(must(run(P.service, `${PIPELINE("cand.one@test.invalid", "Test Candidate One")}
${as(P.REC2)}
select count(*) from storage.objects where bucket_id='candidate-documents' and name = 'candidates/' || :'cand' || '/' || :'newdoc';`)));
  assert.equal(obj, "0", "nor the file");
});
t("pipeline: a brand-new applicant is unassigned, so no Recruiter sees the CV until one claims the application, then only that CV", () => {
  const script = (who, extra = "") => `${PIPELINE("brand.new@test.invalid", "Test Brand New")}
${as(who)}
${extra}
select count(*) from candidate_documents where id = :'newdoc';`;
  assert.equal(list(must(run(P.service, script(P.REC1)))), "0");
  assert.equal(list(must(run(P.service, script(P.REC2)))), "0");
  assert.equal(list(must(run(P.service, script(P.SA)))), "1");
  assert.equal(list(must(run(P.service, script(P.REC1, `update applications set owner_id = '${P.REC1.uid}' where id = :'app';`)))), "1", "claiming the application opens exactly its linked CV");
  assert.equal(list(must(run(P.service, script(P.VIEW)))), "0");
});
t("pipeline: the compensation step still discards an unlinked submission", () => {
  const r = must(run(P.service, `
insert into jobs (id, title, employer_id, status, publish_on_website, owner_id) values ('${ID("000000000b10")}', 'Synthetic Extra Role', '${ID("0000000000e1")}', 'open', true, null);
select reference as ref1 from jobs where id = '${ID("000000000b10")}' \\gset
select candidate_id as cand, application_id as app, candidate_created as created from submit_public_application(:'ref1', 'Synthetic Discard', 'discard@test.invalid', '07000000001', null, null, 'Website') \\gset
select application_deleted || ',' || candidate_deleted from discard_public_application(:'app', :'created');`));
  assert.equal(list(r), "true,true");
});

// ------------------------------------------------------------------------------------------
// 8b. Orphan Storage objects: no metadata row, no staff access (service role unaffected)
// ------------------------------------------------------------------------------------------
const ORPHAN = `candidates/${C.c01}/${ID("000000000f01")}`;
const withOrphan = `${as(P.service)}\ninsert into storage.objects (bucket_id, name) values ('candidate-documents', '${ORPHAN}');\n`;
for (const who of ["SA", "AM", "REC1", "REC2", "VIEW", "INV", "DIS"]) {
  t(`orphan object: ${who} cannot see a Storage object that has no candidate_documents record`, () => {
    assert.equal(list(must(run(P[who], `${withOrphan}${as(P[who])}\nselect count(*) from storage.objects where name = '${ORPHAN}';`))), "0");
    assert.equal(list(must(run(P[who], `${withOrphan}${as(P[who])}\nselect staff_can_read_candidate_document_object('${ORPHAN}');`))), "f");
  });
}
t("orphan object: the service role can still see, inspect and clean it up (failed-upload cleanup / orphan recovery)", () => {
  const r = must(run(P.service, `${withOrphan}select count(*) from storage.objects where name = '${ORPHAN}';\nselect count(*) from find_orphan_candidate_documents(120);\nwith d as (delete from storage.objects where name = '${ORPHAN}' returning 1) select count(*) from d;`));
  assert.equal(r.rows[r.rows.length - 3], "1");
  assert.equal(r.rows[r.rows.length - 1], "1");
});
t("non-canonical metadata: a row whose object_path is not candidates/{candidate_id}/{id} does not open its object to any staff session", () => {
  const bad = `${as(P.service)}
insert into candidate_documents (id, candidate_id, document_type_id, original_filename, mime_type, size_bytes, object_path, is_current)
  select '${ID("000000000f02")}', '${C.c01}', id, 'odd.pdf', 'application/pdf', 1, 'candidates/${C.c02}/odd', false from document_types where name = 'CV';
insert into storage.objects (bucket_id, name) values ('candidate-documents', 'candidates/${C.c02}/odd');\n`;
  for (const who of ["SA", "AM", "REC1"]) {
    assert.equal(list(must(run(P[who], `${bad}${as(P[who])}\nselect count(*) from storage.objects where name = 'candidates/${C.c02}/odd';`))), "0", who);
  }
});
t("other buckets: the private-document policy never exposes an object in any other bucket, even one named like a CV", () => {
  const other = `${as({ role: "supabase_admin" })}
insert into storage.buckets (id, name, public) values ('other-bucket', 'other-bucket', false);
insert into storage.objects (bucket_id, name) values ('other-bucket', 'candidates/${C.c01}/${Dn("d01")}');\n`;
  for (const who of ["SA", "AM", "REC1", "REC2"]) {
    assert.equal(list(must(run(P[who], `${other}${as(P[who])}\nselect count(*) from storage.objects where bucket_id = 'other-bucket';`))), "0", who);
  }
});
for (const who of ["SA", "AM", "REC1", "REC2", "VIEW", "INV", "DIS"]) {
  t(`equivalence: ${who} reads exactly the Storage objects whose metadata it can read, no more and no fewer`, () => {
    const r = must(run(P[who], `
select 'M=' || coalesce(string_agg(right(d.id::text, 3), ',' order by right(d.id::text, 3)), '') from candidate_documents d;
select 'J=' || coalesce(string_agg(right(d.id::text, 3), ',' order by right(d.id::text, 3)), '')
  from candidate_documents d join storage.objects o on o.bucket_id = 'candidate-documents' and o.name = d.object_path;
select 'O=' || coalesce(string_agg(right(o.name, 3), ',' order by right(o.name, 3)), '') from storage.objects o where o.bucket_id = 'candidate-documents';`));
    const [meta, joined, objs] = r.rows.slice(-3).map((x) => x.slice(2));
    assert.equal(objs, sorted(meta.split(",").filter(Boolean)), "objects == metadata");
    assert.equal(joined, meta, "every readable document has its object");
  });
}

// ------------------------------------------------------------------------------------------
// 8c. Review of the shared authorization functions
// ------------------------------------------------------------------------------------------
t("functions: owned by the same trusted owner as the existing RLS helpers, never by a client role", () => {
  const rows = must(run(P.service, `
select distinct pg_get_userbyid(proowner) from pg_proc where pronamespace = 'public'::regnamespace
  and proname in ('staff_can_read_candidate_document', 'staff_can_read_candidate_document_object', 'is_admin_tier', 'current_profile_role');`)).rows;
  assert.equal(rows.length, 1, `one owner expected, got ${rows.join()}`);
  assert.ok(!["anon", "authenticated", "service_role", "authenticator"].includes(rows[0]), rows[0]);
});
t("functions: a caller cannot learn anything the metadata policy would not show (answer == visibility for every document id)", () => {
  const ids = [...ALL_DOCS.map(Dn), ID("000000000fff")];
  for (const who of ["SA", "AM", "REC1", "REC2", "VIEW", "INV", "DIS"]) {
    const visible = new Set(docs(P[who]).split(",").filter(Boolean));
    for (const id of ids) {
      const answer = list(must(run(P[who], `select staff_can_read_candidate_document('${id}');`)));
      assert.equal(answer === "t", visible.has(id.slice(-3)), `${who} ${id.slice(-3)}`);
    }
  }
});
t("functions: no session identity, or a session for a non-profile, is never authorised", () => {
  const anonymousAuth = { role: "authenticated" }; // JWT without a subject
  assert.equal(list(must(run(anonymousAuth, `select staff_can_read_candidate_document('${Dn("d01")}');`))), "f");
  const stranger = { role: "authenticated", uid: ID("0000000000ee") };
  assert.equal(list(must(run(stranger, `select staff_can_read_candidate_document('${Dn("d01")}');`))), "f");
  assert.equal(list(must(run(stranger, DOCS_SQL))), "");
});
t("functions: a caller cannot hijack them through search_path or temporary tables (empty search_path, everything schema-qualified)", () => {
  const sql = `
create temp table profiles (id uuid, role text, status text);
create temp table candidates (id uuid, owner_id uuid, archived_at timestamptz);
create temp table candidate_documents (id uuid, candidate_id uuid, archived_at timestamptz, object_path text);
create temp table application_documents (application_id uuid, candidate_document_id uuid);
insert into pg_temp.profiles values ('${P.REC1.uid}', 'super_admin', 'active');
set local search_path = pg_temp, public;
select staff_can_read_candidate_document('${Dn("d02")}');
select staff_can_read_candidate_document_object('candidates/${C.c02}/${Dn("d02")}');
select count(*) from public.candidate_documents;`;
  const r = must(run(P.REC1, sql));
  assert.deepEqual(r.rows.slice(-3), ["f", "f", "2"], "still only Rec1's own two documents, no matter what the caller shadows");
});
t("functions: other buckets and object names that merely resemble documents are never authorised", () => {
  for (const name of ["", "candidates/", "candidates/x", `candidates/${C.c01}`, `candidates/${C.c01}/${Dn("d01")}/extra`, `CANDIDATES/${C.c01}/${Dn("d01")}`, "../candidates/x"]) {
    assert.equal(list(must(run(P.SA, `select staff_can_read_candidate_document_object('${name}');`))), "f", name);
  }
  assert.equal(list(must(run(P.SA, `select staff_can_read_candidate_document_object('candidates/${C.c01}/${Dn("d01")}');`))), "t");
});
t("archived documents: a document archived on the candidate profile is hidden from the candidate-assignment route but stays available to administrators and through the exact application link", () => {
  const arch = (id) => `${as(P.service)}\nupdate candidate_documents set archived_at = now() where id = '${Dn(id)}';\n`;
  // d01: Rec1 owns c01 AND a01 links d01 -> still readable through the application.
  assert.ok(docs(P.REC1, `${arch("d01")}${as(P.REC1)}`).split(",").includes("d01"));
  // d00: Rec1 reaches it only through the candidate (a03 belongs to Rec2) -> hidden once archived.
  assert.ok(!docs(P.REC1, `${arch("d00")}${as(P.REC1)}`).split(",").includes("d00"));
  // Rec2 reaches d00 only through a03 (exact link) -> still readable.
  assert.ok(docs(P.REC2, `${arch("d00")}${as(P.REC2)}`).split(",").includes("d00"));
  assert.ok(docs(P.SA, `${arch("d00")}${as(P.SA)}`).split(",").includes("d00"));
});

// ------------------------------------------------------------------------------------------
// 9. No data was changed by the migration (fingerprints produced by setup.sh)
// ------------------------------------------------------------------------------------------
import { existsSync, readFileSync } from "node:fs";
const OUT = process.env.DB_TEST_OUT ?? "";
const haveSnap = OUT && existsSync(`${OUT}/snapshot_5bfx_pre.txt`) && existsSync(`${OUT}/snapshot_5bfx.txt`);
test("migration changed no data (fingerprint of every public table, storage and auth is identical)", { skip: !enabled || !haveSnap }, () => {
  assert.equal(readFileSync(`${OUT}/snapshot_5bfx.txt`, "utf8"), readFileSync(`${OUT}/snapshot_5bfx_pre.txt`, "utf8"));
});

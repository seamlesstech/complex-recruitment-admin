// Phase 5A database security regression suite.
//
// Runs REAL SQL against a LOCAL, throwaway PostgreSQL database (built by
// supabase/tests/local/setup.sh from the repo's migrations and synthetic fixtures), switching
// role and JWT claims exactly as PostgREST does (SET LOCAL ROLE + request.jwt.claims).
// Every case runs in its own transaction that is rolled back.
//
//   DB_TEST=1 DB_TEST_DB=cx_after  node --test tests/db/security-regression.test.mjs
//   DB_TEST=1 DB_TEST_DB=cx_before node --test tests/db/security-regression.test.mjs   (shows what the migration fixes)
//
// It refuses to run against any non-local host. It is skipped unless DB_TEST=1, so `npm test`
// never needs a database. This is a model of Supabase (no GoTrue / PostgREST / Storage API):
// it verifies database privileges, RLS, triggers and functions, not the HTTP layers.

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const HOST = process.env.DB_TEST_HOST ?? "127.0.0.1";
const PORT = process.env.DB_TEST_PORT ?? "54329";
const DB = process.env.DB_TEST_DB ?? "cx_after";
const OUT = process.env.DB_TEST_OUT ?? "";
const enabled = process.env.DB_TEST === "1";
if (enabled && !["127.0.0.1", "localhost", "::1"].includes(HOST)) {
  throw new Error(`Refusing to run database tests against non-local host ${HOST}`);
}
// Phase 5B narrows Recruiter document visibility (see tests/db/document-access.test.mjs). On a
// Phase 5B database (cx_5b*) a Recruiter reads only documents of candidates/applications assigned to
// them; every other 5A expectation is unchanged. Phase 5C (databases cx_5c*) additionally closes the
// personal-data tables to the Viewer role, makes audit events Super-Admin-only, restricts notes to
// records the author may manage and removes every direct role/status write; those expectations are
// parametrised below, everything else in this file runs unchanged on every database.
const IS_5B = /^cx_5[bc]/.test(DB);
const IS_5C = DB.startsWith("cx_5c");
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
const C = { c1: ID("000000000c01"), c2: ID("000000000c02"), c3: ID("000000000c03") };
const D = { d0: ID("000000000d00"), d1: ID("000000000d01"), d2: ID("000000000d02") };
const A = { a1: ID("000000000a01"), a2: ID("000000000a02") };
const J = { j1: ID("000000000b01"), j2: ID("000000000b02"), j3: ID("000000000b03") };
const E = { e1: ID("000000000e01") };
const STAFF = ["SA", "AM", "REC1", "REC2"];

function run(principal, sql) {
  const claims = JSON.stringify(principal.uid ? { sub: principal.uid, role: principal.role } : { role: principal.role });
  const script = [
    "\\set VERBOSITY verbose",
    "begin;",
    `select set_config('role', '${principal.role}', true) \\gset`,
    `select set_config('request.jwt.claims', '${claims}', true) \\gset`,
    "\\echo @@BEGIN@@",
    sql,
    "\\echo @@END@@",
    "rollback;",
  ].join("\n");
  const r = spawnSync(
    "psql",
    ["-X", "-q", "-A", "-t", "-h", HOST, "-p", PORT, "-U", "supabase_admin", "-d", DB, "-v", "ON_ERROR_STOP=1"],
    { input: script, encoding: "utf8" },
  );
  const out = r.stdout ?? "";
  const body = out.includes("@@BEGIN@@") ? out.split("@@BEGIN@@")[1].split("@@END@@")[0] : "";
  const m = /ERROR:\s+([0-9A-Z]{5}):\s*(.*)/.exec(r.stderr ?? "");
  const finished = out.includes("@@END@@");
  return {
    ok: finished && !m,
    code: m?.[1] ?? null,
    message: m?.[2] ?? "",
    rows: body.split("\n").map((s) => s.trim()).filter(Boolean),
    stderr: r.stderr ?? "",
  };
}
const n = (r) => Number(r.rows[0]);
const okCount = (principal, sql) => { const r = run(principal, sql); assert.ok(r.ok, `${sql}\n${r.stderr}`); return n(r); };
const denied = (r, why = "") => assert.equal(r.code, "42501", `expected permission/RLS denial${why ? ` (${why})` : ""}, got ${r.ok ? "success: " + r.rows.join("|") : r.code + " " + r.message}`);
const privilegeRows = (sql) => { const r = run({ role: "service_role" }, sql); assert.ok(r.ok, r.stderr); return r.rows; };

const INTERNAL_TABLES = [
  "profiles", "employers", "employer_contacts", "candidates", "staff_requests", "jobs", "applications", "enquiries",
  "candidate_notes", "application_notes", "staff_request_notes", "enquiry_notes", "job_notes",
  "candidate_documents", "application_documents", "audit_events", "activity_events",
  "notifications", "notification_preferences", "sectors", "document_types", "notification_event_types",
  "intake_rate_limit_buckets",
];

// ------------------------------------------------------------------------------------------
// ANONYMOUS ACCESS
// ------------------------------------------------------------------------------------------
t("anon: public_jobs still lists exactly the published open vacancies", () => {
  assert.equal(okCount(P.anon, "select count(*) from public_jobs;"), 2);
});
t("anon: public_jobs still exposes only allow-listed columns (no id, owner, employer)", () => {
  const rows = privilegeRows("select column_name from information_schema.columns where table_schema='public' and table_name='public_jobs' and column_name in ('id','owner_id','created_by','employer_id','staff_request_id');");
  assert.deepEqual(rows, []);
});
t("F-1: anon cannot read effective_notification_preferences", () => {
  denied(run(P.anon, "select count(*) from effective_notification_preferences;"));
});
t("F-1: anon cannot read the staff profile ids through any route", () => {
  const r = run(P.anon, "select count(*) from effective_notification_preferences;");
  assert.ok(!r.ok || n(r) === 0, "anonymous callers must never receive rows");
});
for (const table of INTERNAL_TABLES) {
  t(`anon: no access to ${table}`, () => {
    const r = run(P.anon, `select count(*) from ${table};`);
    assert.ok(!r.ok ? r.code === "42501" : n(r) === 0, `${table} leaked: ${r.rows.join("|")}`);
  });
}
t("F-3: anon holds no privilege on any public relation except SELECT on public_jobs", () => {
  const rows = privilegeRows(`
    select c.relname || ':' || p.priv from pg_class c join pg_namespace ns on ns.oid=c.relnamespace
    cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p(priv)
    where ns.nspname='public' and c.relkind in ('r','v','m','p') and has_table_privilege('anon', c.oid, p.priv)
      and not (c.relname='public_jobs' and p.priv='SELECT');`);
  assert.deepEqual(rows, []);
});
for (const stmt of [
  "insert into candidates (full_name) values ('x');",
  "update candidates set full_name='x';",
  "delete from candidates;",
  "truncate candidates;",
  "insert into enquiries (contact_name, type, message) values ('x','general','x');",
]) {
  t(`anon: cannot write (${stmt.slice(0, 40)}...)`, () => denied(run(P.anon, stmt)));
}
t("anon: private Storage objects are invisible and cannot be written", () => {
  assert.equal(okCount(P.anon, "select count(*) from storage.objects where bucket_id='candidate-documents';"), 0);
  denied(run(P.anon, "insert into storage.objects (bucket_id, name) values ('candidate-documents','candidates/x/y');"));
});
t("anon: cannot call the intake RPCs or helper functions", () => {
  denied(run(P.anon, "select * from submit_public_application('JOB-0001','x','x@x.invalid','1');"));
  denied(run(P.anon, "select check_public_intake_rate_limit('k', 60, 5);"));
  if (DB !== "cx_before") denied(run(P.anon, "select is_admin_tier();"));
});

// ------------------------------------------------------------------------------------------
// AUTHENTICATED ACCESS: legitimate access preserved
// ------------------------------------------------------------------------------------------
for (const who of ["SA", "AM", "REC1", "REC2", "VIEW"]) {
  t(`${who}: can read candidates, jobs, applications, enquiries, staff requests, employers`, () => {
    for (const [table, expected] of [["candidates", 3], ["jobs", 3], ["applications", 2], ["enquiries", 2], ["staff_requests", 1], ["employers", 1]]) {
      // Phase 5C: a Viewer reads no operational base table at all (personal and internal free text live
      // there); the same oversight is preserved through the allow-listed viewer_* views, checked below.
      const viewerBase = IS_5C && who === "VIEW";
      assert.equal(okCount(P[who], `select count(*) from ${table};`), viewerBase ? 0 : expected, `${who} ${table}`);
      if (viewerBase && table !== "employers") {
        assert.equal(okCount(P[who], `select count(*) from viewer_${table};`), expected, `${who} viewer_${table}`);
      }
    }
  });
}
for (const who of ["SA", "AM", "REC1", "REC2", "VIEW"]) {
  // Phase 5C: a Viewer has no owner picker and sees only their own profile; the Team page shows them their
  // own row plus team_summary() totals. Every other role still sees the whole roster.
  const ownOnly = IS_5C && who === "VIEW";
  t(`${who}: ${ownOnly ? "sees only their own profile (Phase 5C) and the per-role totals" : "sees the whole team roster (needed by owner pickers and the Team page)"}`, () => {
    assert.equal(okCount(P[who], "select count(*) from profiles;"), ownOnly ? 1 : 7);
    if (ownOnly) {
      assert.equal(okCount(P[who], `select count(*) from profiles where id = '${P[who].uid}';`), 1);
      assert.equal(okCount(P[who], "select coalesce(sum(active_members), 0) from team_summary();"), okCount(P.SA, "select count(*) from profiles where status = 'active';"));
    }
  });
}
// Phase 5C: the only fixture note is on c01, assigned to REC1, so REC2 (neither assigned nor an eligible
// unassigned record) no longer reads it; administrators and the assigned Recruiter still do.
for (const [who, expected] of [["SA", 1], ["AM", 1], ["REC1", 1], ["REC2", IS_5C ? 0 : 1], ["VIEW", 0]]) {
  t(`${who}: internal notes ${expected ? "readable" : who === "VIEW" ? "not readable (Viewer)" : "not readable (not their record, Phase 5C)"}`, () => {
    assert.equal(okCount(P[who], "select count(*) from candidate_notes;"), expected);
  });
}
// [who, documents visible, application links visible] on the base fixtures.
const DOC_EXPECT = IS_5B
  ? [["SA", 3, 2], ["AM", 3, 2], ["REC1", 2, 1], ["REC2", 1, 1], ["VIEW", 0, 0]]
  : [["SA", 3, 2], ["AM", 3, 2], ["REC1", 3, 2], ["REC2", 3, 2], ["VIEW", 0, 0]];
for (const [who, docs, links] of DOC_EXPECT) {
  t(`${who}: candidate document metadata ${docs ? "readable" : "not readable (Viewer)"}`, () => {
    assert.equal(okCount(P[who], "select count(*) from candidate_documents;"), docs);
    assert.equal(okCount(P[who], "select count(*) from application_documents;"), links);
  });
}
for (const [who, expected] of [["SA", 1], ["AM", IS_5C ? 0 : 1], ["REC1", 0], ["VIEW", 0]]) {
  t(`${who}: audit_events ${expected ? (IS_5C ? "readable (Super Admin only)" : "readable (admin tier)") : "denied by RLS"}`, () => {
    assert.equal(okCount(P[who], "select count(*) from audit_events;"), expected);
  });
}
for (const who of ["INV", "DIS"]) {
  t(`${who}: an Invited / Disabled account sees nothing and can change nothing`, () => {
    for (const table of ["profiles", "candidates", "jobs", "applications", "enquiries", "staff_requests", "employers", "candidate_documents", "candidate_notes", "activity_events", "sectors"]) {
      assert.equal(okCount(P[who], `select count(*) from ${table};`), 0, `${who} ${table}`);
    }
    denied(run(P[who], "insert into candidates (full_name) values ('x');"));
    assert.equal(okCount(P[who], `with u as (update candidates set availability='working' where id='${C.c3}' returning 1) select count(*) from u;`), 0);
    assert.equal(okCount(P[who], "select count(*) from effective_notification_preferences;"), 0);
    assert.equal(okCount(P[who], "select count(*) from storage.objects where bucket_id='candidate-documents';"), 0);
  });
}

// mutations -------------------------------------------------------------------------------
const upd = (id, extra = "") => `with u as (update candidates set availability='working'${extra} where id='${id}' and archived_at is null returning id) select count(*) from u;`;
t("Super Admin and Manager can update any candidate", () => {
  for (const who of ["SA", "AM"]) for (const id of [C.c1, C.c2, C.c3]) assert.equal(okCount(P[who], upd(id)), 1, `${who} ${id}`);
});
t("Recruiter: updates own and unassigned candidates only; claiming works", () => {
  assert.equal(okCount(P.REC1, upd(C.c1)), 1, "own");
  assert.equal(okCount(P.REC1, upd(C.c3)), 1, "unassigned");
  assert.equal(okCount(P.REC1, upd(C.c3, `, owner_id='${P.REC1.uid}'`)), 1, "claim");
  assert.equal(okCount(P.REC1, upd(C.c2)), 0, "another recruiter's candidate matches no row (RLS) and raises no error");
});
t("Recruiter cannot hand a record to another user", () => {
  denied(run(P.REC1, upd(C.c1, `, owner_id='${P.REC2.uid}'`)));
});
t("Viewer cannot mutate: updates match nothing, inserts are denied", () => {
  assert.equal(okCount(P.VIEW, upd(C.c1)), 0);
  denied(run(P.VIEW, "insert into candidates (full_name) values ('x');"));
  denied(run(P.VIEW, "insert into jobs (title, employer_id) values ('x', '" + ID("0000000000e1") + "');"));
  denied(run(P.VIEW, `insert into candidate_notes (candidate_id, author_id, body) values ('${C.c1}','${P.VIEW.uid}','x');`));
});
t("Candidate update: a missing record also matches no row", () => {
  assert.equal(okCount(P.SA, upd(ID("000000000fff"))), 0);
});
t("Candidate update: a non-existent owner is a foreign-key violation (23503)", () => {
  const r = run(P.SA, upd(C.c1, `, owner_id='${ID("000000000fff")}'`));
  assert.equal(r.code, "23503");
});
t("Recruiter can create candidates and jobs; triggers still fire without EXECUTE grants", () => {
  const ref = run(P.REC1, "insert into candidates (full_name) values ('Synthetic New') returning reference;");
  assert.ok(ref.ok && /^CAN-/.test(ref.rows[0]), ref.stderr);
  assert.ok(run(P.REC1, `insert into jobs (title, employer_id, created_by) values ('Synthetic Job', '${ID("0000000000e1")}', '${P.REC1.uid}') returning reference;`).ok);
  const touched = run(P.REC1, `update candidates set availability='working' where id='${C.c1}' returning (updated_at = now());`);
  assert.equal(touched.rows[0], "t", "set_updated_at trigger must still run");
});
t("Recruiter can add notes as themselves, not as someone else; Manager can too", () => {
  // Phase 5C: a Recruiter adds notes only to records they may manage (their own or unassigned): c3 is unassigned.
  assert.ok(run(P.REC1, `insert into candidate_notes (candidate_id, author_id, body) values ('${IS_5C ? C.c3 : C.c2}','${P.REC1.uid}','x');`).ok);
  assert.ok(run(P.AM, `insert into candidate_notes (candidate_id, author_id, body) values ('${C.c2}','${P.AM.uid}','x');`).ok);
  denied(run(P.REC1, `insert into candidate_notes (candidate_id, author_id, body) values ('${C.c2}','${P.REC2.uid}','x');`));
});
t("Application, enquiry and staff-request ownership rules are unchanged", () => {
  const app = (who, id) => okCount(P[who], `with u as (update applications set status='reviewing' where id='${id}' returning 1) select count(*) from u;`);
  assert.equal(app("REC1", A.a1), 1); assert.equal(app("REC1", A.a2), 0); assert.equal(app("AM", A.a2), 1); assert.equal(app("VIEW", A.a1), 0);
  assert.equal(okCount(P.REC1, `with u as (update enquiries set status='in_review', owner_id='${P.REC1.uid}' where id='${E.e1}' returning 1) select count(*) from u;`), 1);
  assert.equal(okCount(P.VIEW, `with u as (update staff_requests set urgency='urgent' where id='${ID("000000000f01")}' returning 1) select count(*) from u;`), 0);
});
t("Recruiters can still create and publish their own jobs (behaviour deliberately unchanged in 5A)", () => {
  assert.equal(okCount(P.REC1, `with u as (update jobs set status='open', publish_on_website=true where id='${J.j2}' returning 1) select count(*) from u;`), 1);
  assert.equal(okCount(P.REC1, `with u as (update jobs set title='x' where id='${J.j3}' returning 1) select count(*) from u;`), 0);
});
t("Role and status changes remain Super-Admin only", () => {
  // The protect_profiles_privileged_fields trigger raises P0001 ("Only Super Admin may change profile role or status").
  for (const [who, sql] of [
    ["AM", `update profiles set role='super_admin' where id='${P.REC1.uid}';`],
    ["REC1", `update profiles set status='active', role='super_admin' where id='${P.REC1.uid}';`],
  ]) {
    const r = run(P[who], sql);
    assert.ok(!r.ok && ["P0001", "42501"].includes(r.code), `${who}: ${r.code} ${r.message}`);
  }
  if (IS_5C) {
    // Phase 5C: no session, not even a Super Admin's, writes role or status directly any more; account
    // administration is a trusted server workflow (see tests/db/staff-security.test.mjs).
    denied(run(P.SA, `update profiles set role='viewer' where id='${P.REC1.uid}';`));
  } else {
    assert.equal(okCount(P.SA, `with u as (update profiles set role='viewer' where id='${P.REC1.uid}' returning 1) select count(*) from u;`), 1);
  }
});
t("RLS helper functions are callable by authenticated users", () => {
  assert.equal(run(P.SA, "select is_admin_tier();").rows[0], "t");
  assert.equal(run(P.REC1, "select is_admin_tier();").rows[0], "f");
  assert.equal(run(P.REC1, "select current_profile_role();").rows[0], "recruiter");
});
t("F-3: authenticated has no DELETE/TRUNCATE/REFERENCES/TRIGGER anywhere (except own preferences DELETE)", () => {
  const rows = privilegeRows(`
    select c.relname || ':' || p.priv from pg_class c join pg_namespace ns on ns.oid=c.relnamespace
    cross join unnest(array['DELETE','TRUNCATE','REFERENCES','TRIGGER']) p(priv)
    where ns.nspname='public' and c.relkind in ('r','v','m','p') and has_table_privilege('authenticated', c.oid, p.priv)
      and not (c.relname='notification_preferences' and p.priv='DELETE');`);
  assert.deepEqual(rows, []);
});
for (const table of ["candidates", "jobs", "applications", "profiles", "candidate_documents"]) {
  t(`authenticated cannot delete or truncate ${table}`, () => {
    denied(run(P.SA, `truncate ${table};`), "truncate");
    const del = run(P.SA, `delete from ${table};`);
    assert.ok(!del.ok ? del.code === "42501" : del.rows.length === 0, "delete must be denied or match no row");
  });
}

// audit / activity / notifications --------------------------------------------------------
for (const who of ["SA", "AM", "REC1"]) {
  t(`${who}: audit and activity tables cannot be modified by a client`, () => {
    for (const stmt of [
      "insert into audit_events (action, entity_type, entity_id) values ('x','x',gen_random_uuid());",
      "update audit_events set action='x';", "delete from audit_events;", "truncate audit_events;",
      "insert into activity_events (verb, entity_type, entity_id) values ('x','x',gen_random_uuid());",
      "update activity_events set verb='x';", "delete from activity_events;", "truncate activity_events;",
    ]) denied(run(P[who], stmt), stmt);
  });
}
t("Notifications: own rows only; only read_at is writable", () => {
  assert.equal(okCount(P.REC1, "select count(*) from notifications;"), 1);
  assert.equal(okCount(P.REC2, "select count(*) from notifications;"), 0);
  assert.equal(okCount(P.REC1, "with u as (update notifications set read_at=now() returning 1) select count(*) from u;"), 1);
  denied(run(P.REC1, "update notifications set title='tampered';"), "column privilege");
  denied(run(P.REC1, `update notifications set recipient_id='${P.REC2.uid}';`), "column privilege");
  denied(run(P.REC1, "insert into notifications (recipient_id, type, title) values ('" + P.REC1.uid + "','new_enquiry','x');"));
});
t("F-1: the preferences view returns only the caller's own effective preferences", () => {
  assert.equal(okCount(P.REC1, "select count(*) from effective_notification_preferences;"), 6);
  assert.equal(okCount(P.REC1, "select count(distinct profile_id) from effective_notification_preferences;"), 1);
  assert.equal(okCount(P.REC1, `select count(*) from effective_notification_preferences where profile_id <> '${P.REC1.uid}';`), 0);
  assert.equal(run(P.REC1, "select in_app from effective_notification_preferences where event_key='new_enquiry';").rows[0], "f", "own override applied");
  assert.equal(run(P.REC2, "select in_app from effective_notification_preferences where event_key='new_enquiry';").rows[0], "t", "another user is unaffected by REC1's override (default is in-app on)");
});

// ------------------------------------------------------------------------------------------
// DOCUMENT INTEGRITY (F-2)
// ------------------------------------------------------------------------------------------
for (const who of ["SA", "AM", "REC1"]) {
  t(`F-2: ${who} cannot upload into or overwrite the private CV bucket`, () => {
    denied(run(P[who], `insert into storage.objects (bucket_id, name) values ('candidate-documents','candidates/${C.c1}/${ID("000000000dff")}');`), "upload");
    assert.equal(okCount(P[who], `with u as (update storage.objects set metadata='{"tampered":true}' where bucket_id='candidate-documents' returning 1) select count(*) from u;`), 0, "overwrite");
    assert.equal(okCount(P[who], `with u as (update storage.objects set name = name || 'x' where bucket_id='candidate-documents' returning 1) select count(*) from u;`), 0, "rename");
    assert.equal(okCount(P[who], "with d as (delete from storage.objects where bucket_id='candidate-documents' returning 1) select count(*) from d;"), 0, "delete");
  });
}
for (const [who, expected] of [["SA", 3], ["AM", 3], ["REC1", IS_5B ? 2 : 3], ["REC2", IS_5B ? 1 : 3], ["VIEW", 0], ["INV", 0], ["DIS", 0], ["anon", 0]]) {
  t(`authorised CV access preserved: ${who} reads ${expected} object(s) (signed-URL path needs SELECT)`, () => {
    const principal = who === "anon" ? P.anon : P[who];
    assert.equal(okCount(principal, "select count(*) from storage.objects where bucket_id='candidate-documents';"), expected);
  });
}
for (const who of ["SA", "AM", "REC1"]) {
  t(`F-2: ${who} cannot alter, add or remove document records or links`, () => {
    denied(run(P[who], `update candidate_documents set original_filename='x' where id='${D.d1}';`), "metadata update");
    denied(run(P[who], `update candidate_documents set archived_at=now() where id='${D.d1}';`), "archive");
    denied(run(P[who], `update candidate_documents set candidate_id='${C.c2}' where id='${D.d1}';`), "re-point");
    denied(run(P[who], `insert into candidate_documents (candidate_id, document_type_id, original_filename, mime_type, size_bytes, object_path) select '${C.c1}', id, 'x','application/pdf',1,'candidates/${C.c1}/x' from document_types limit 1;`), "insert");
    denied(run(P[who], `insert into application_documents (application_id, candidate_document_id) values ('${A.a1}','${D.d0}');`), "link");
    denied(run(P[who], `update application_documents set candidate_document_id='${D.d0}' where application_id='${A.a1}';`), "re-link");
    const del = run(P[who], "delete from application_documents;");
    assert.ok(!del.ok ? del.code === "42501" : del.rows.length === 0);
  });
}
t("F-2: cross-candidate linking is refused even for privileged roles (trigger)", () => {
  // Application A1 belongs to candidate 1; document D2 belongs to candidate 2.
  const r = run(P.service, `insert into application_documents (application_id, candidate_document_id) values ('${A.a1}','${D.d2}');`);
  assert.equal(r.code, "23514", r.stderr);
  assert.match(r.message, /candidate_mismatch/);
});
t("F-2: a same-candidate link is still allowed for the trusted pipeline", () => {
  assert.ok(run(P.service, `insert into application_documents (application_id, candidate_document_id) values ('${A.a1}','${D.d0}');`).ok);
});
t("F-2: an existing link can never be moved (trigger, privileged roles included)", () => {
  assert.equal(run(P.service, `update application_documents set candidate_document_id='${D.d0}' where application_id='${A.a1}';`).code, "42501");
  assert.equal(run(P.service, `update application_documents set application_id='${A.a2}' where candidate_document_id='${D.d1}';`).code, "42501");
});
for (const [col, val] of [
  ["original_filename", "'x'"], ["mime_type", "'application/msword'"], ["size_bytes", "5"], ["object_path", "'candidates/x/y'"],
  ["candidate_id", `'${C.c2}'`], ["uploaded_at", "now() - interval '1 day'"],
]) {
  t(`F-2: candidate document ${col} is immutable (trigger, privileged roles included)`, () => {
    assert.equal(run(P.service, `update candidate_documents set ${col}=${val} where id='${D.d1}';`).code, "42501");
  });
}
t("F-2: a superseded CV can never become current again, or be re-pointed", () => {
  assert.equal(run(P.service, `update candidate_documents set is_current=true where id='${D.d0}';`).code, "42501");
  assert.equal(run(P.service, `update candidate_documents set superseded_by_id='${D.d2}' where id='${D.d0}';`).code, "42501");
});
t("F-2: ordinary lifecycle changes the pipeline needs remain allowed", () => {
  assert.ok(run(P.service, `update candidate_documents set is_current=false where id='${D.d2}';`).ok);
  assert.ok(run(P.service, `update candidate_documents set expiry_date=current_date, archived_at=now() where id='${D.d2}';`).ok);
});
t("historical record: existing CV links are exactly as seeded", () => {
  const rows = privilegeRows("select application_id || '>' || candidate_document_id from application_documents order by 1;");
  assert.deepEqual(rows, [`${A.a1}>${D.d1}`, `${A.a2}>${D.d2}`]);
  assert.deepEqual(privilegeRows("select id || ':' || case when is_current then 't' else 'f' end || ':' || coalesce(superseded_by_id::text,'-') from candidate_documents order by id;"),
    [`${D.d0}:f:${D.d1}`, `${D.d1}:t:-`, `${D.d2}:t:-`]);
});

// ------------------------------------------------------------------------------------------
// PUBLIC WEBSITE / TRUSTED PIPELINE (service role)
// ------------------------------------------------------------------------------------------
t("public CV upload, versioning and linking still work end to end", () => {
  const r = run(P.service, `
do $$
declare
  v_ref1 text; v_ref2 text; v_cand uuid; v_app1 uuid; v_app2 uuid; v_doc1 uuid := gen_random_uuid(); v_doc2 uuid := gen_random_uuid();
  v_cur uuid; v_old_current boolean; v_old_super uuid; v_links int;
begin
  select reference into v_ref1 from jobs where id = '${J.j1}';
  select reference into v_ref2 from jobs where id = '${J.j2}';
  select candidate_id, application_id into v_cand, v_app1
    from submit_public_application(v_ref1, 'Synthetic Applicant', 'applicant@test.invalid', '07000000000', 'AB1 2CD', 'hello', 'Website');
  insert into storage.objects (bucket_id, name) values ('candidate-documents', 'candidates/' || v_cand || '/' || v_doc1);
  perform attach_public_application_cv(v_app1, v_doc1, 'first.pdf', 'application/pdf', 1234);

  -- a second application by the same person with a new CV supersedes the first CV
  select application_id into v_app2 from submit_public_application(v_ref2, 'Synthetic Applicant', 'applicant@test.invalid', '07000000000', 'AB1 2CD', 'again', 'Website');
  insert into storage.objects (bucket_id, name) values ('candidate-documents', 'candidates/' || v_cand || '/' || v_doc2);
  perform attach_public_application_cv(v_app2, v_doc2, 'second.pdf', 'application/pdf', 4321);

  select id into v_cur from candidate_documents where candidate_id = v_cand and is_current;
  select is_current, superseded_by_id into v_old_current, v_old_super from candidate_documents where id = v_doc1;
  select count(*) into v_links from application_documents where candidate_document_id in (v_doc1, v_doc2);
  if v_cur <> v_doc2 then raise exception 'new CV is not current'; end if;
  if v_old_current or v_old_super <> v_doc2 then raise exception 'previous CV not superseded correctly'; end if;
  if (select candidate_document_id from application_documents where application_id = v_app1) <> v_doc1 then raise exception 'historical link changed'; end if;
  if (select candidate_document_id from application_documents where application_id = v_app2) <> v_doc2 then raise exception 'new link wrong'; end if;
  if v_links <> 2 then raise exception 'expected 2 links, got %', v_links; end if;
end $$;
select 'PIPELINE_OK';`);
  assert.ok(r.ok && r.rows.includes("PIPELINE_OK"), r.stderr);
});
t("public application with no CV, and discard compensation, still work", () => {
  const r = run(P.service, `
do $$
declare v_ref text; v_cand uuid; v_app uuid; v_created boolean; v_deleted boolean; v_cdeleted boolean;
begin
  select reference into v_ref from jobs where id = '${J.j1}';
  select candidate_id, application_id, candidate_created into v_cand, v_app, v_created
    from submit_public_application(v_ref, 'Synthetic Discard', 'discard@test.invalid', '07000000001', null, null, 'Website');
  select application_deleted, candidate_deleted into v_deleted, v_cdeleted from discard_public_application(v_app, v_created);
  if not v_deleted or not v_cdeleted then raise exception 'discard did not remove the submission'; end if;
end $$;
select 'DISCARD_OK';`);
  assert.ok(r.ok && r.rows.includes("DISCARD_OK"), r.stderr);
});
t("deleting a candidate that has CV versions still cascades (guard does not block ON DELETE actions)", () => {
  const r = run(P.service, `
insert into candidates (id, full_name) values ('${ID("000000000c99")}', 'Synthetic Cascade');
insert into candidate_documents (id, candidate_id, document_type_id, original_filename, mime_type, size_bytes, object_path, is_current)
  select '${ID("000000000d98")}', '${ID("000000000c99")}', id, 'a.pdf', 'application/pdf', 1, 'candidates/${ID("000000000c99")}/${ID("000000000d98")}', false from document_types where name='CV';
insert into candidate_documents (id, candidate_id, document_type_id, original_filename, mime_type, size_bytes, object_path, is_current)
  select '${ID("000000000d99")}', '${ID("000000000c99")}', id, 'b.pdf', 'application/pdf', 1, 'candidates/${ID("000000000c99")}/${ID("000000000d99")}', true from document_types where name='CV';
update candidate_documents set superseded_by_id='${ID("000000000d99")}' where id='${ID("000000000d98")}';
delete from candidates where id='${ID("000000000c99")}';
select count(*) from candidate_documents where candidate_id='${ID("000000000c99")}';`);
  assert.ok(r.ok, r.stderr);
  assert.equal(n(r), 0);
});
t("orphan-CV sweep and intake rate limiting still work for the service role", () => {
  assert.ok(run(P.service, "select count(*) from find_orphan_candidate_documents(120);").ok);
  const r1 = run(P.service, "select * from check_public_intake_rate_limit('p5a-test-bucket', 60, 1);");
  assert.ok(r1.ok, r1.stderr);
});
for (const type of ["employer", "candidate", "general", "partnership", "cpc_training"]) {
  t(`Website enquiry insert (${type}) still works through the service role`, () => {
    const r = run(P.service, `insert into enquiries (contact_name, email, type, message, source, status, owner_id, employer_id) values ('Synthetic Contact','x@test.invalid','${type}','Synthetic message','Website','new',null,null) returning reference;`);
    assert.ok(r.ok && /^ENQ-/.test(r.rows[0]), r.stderr);
  });
}
t("service role can still do every trusted admin write the app performs", () => {
  assert.ok(run(P.service, `insert into staff_requests (employer_id, requirement_title, quantity_required) values ('${ID("0000000000e1")}','Synthetic',1) returning reference;`).ok);
  assert.ok(run(P.service, `insert into audit_events (action, entity_type, entity_id) values ('x','x',gen_random_uuid());`).ok);
  assert.ok(run(P.service, `insert into notifications (recipient_id, type, title) values ('${P.REC1.uid}','new_enquiry','x');`).ok);
});

// ------------------------------------------------------------------------------------------
// AUTHENTICATION ARCHITECTURE (database side)
// ------------------------------------------------------------------------------------------
t("auth: creating an Auth user still creates a least-privileged profile (trigger fires for the auth provider role)", () => {
  const r = run({ role: "supabase_auth_admin" }, `
insert into auth.users (id, email, raw_user_meta_data) values ('${ID("0000000000b1")}','new.invitee@test.invalid','{"display_name":"New Invitee","role":"super_admin","status":"active"}');
select set_config('role','service_role',true) \\gset
select role::text || '/' || status::text from public.profiles where id='${ID("0000000000b1")}';`);
  assert.ok(r.ok, r.stderr);
  assert.equal(r.rows[0], "viewer/invited", "signup metadata must never grant a role or status");
});
t("auth: invitation role assignment and activation succeed only for Invited profiles (service role)", () => {
  const r = run(P.service, `
with u as (update profiles set role='recruiter' where id='${P.INV.uid}' and status='invited' returning id) select count(*) from u;
with u as (update profiles set status='active', joined_at=now() where id='${P.INV.uid}' and status='invited' returning id) select count(*) from u;
with u as (update profiles set status='active', joined_at=now() where id='${P.INV.uid}' and status='invited' returning id) select count(*) from u;
with u as (update profiles set status='active' where id='${P.DIS.uid}' and status='invited' returning id) select count(*) from u;
with u as (update profiles set status='active' where id='${P.REC1.uid}' and status='invited' returning id) select count(*) from u;`);
  assert.ok(r.ok, r.stderr);
  assert.deepEqual(r.rows, ["1", "1", "0", "0", "0"], "first activation works once; Active/Disabled can never be activated");
});
t("auth: onboarding eligibility reads (profile + Auth user) work for the service role", () => {
  assert.ok(run(P.service, `select status from profiles where id='${P.INV.uid}';`).ok);
  assert.ok(run(P.service, `select invited_at, email_confirmed_at from auth.users where id='${P.INV.uid}';`).ok);
});
t("auth: active-profile enforcement unchanged (Active sees own row, Invited/Disabled do not)", () => {
  for (const who of STAFF.concat(["VIEW"])) assert.equal(okCount(P[who], `select count(*) from profiles where id='${P[who].uid}';`), 1);
  for (const who of ["INV", "DIS"]) assert.equal(okCount(P[who], `select count(*) from profiles where id='${P[who].uid}';`), 0);
});
t("auth: an authenticated user cannot call the trigger functions directly", () => {
  for (const fn of ["handle_new_user()", "protect_profile_privileged_fields()", "set_reference()", "set_updated_at()", "guard_candidate_document_history()"]) {
    const r = run(P.SA, `select ${fn};`);
    assert.ok(!r.ok && (r.code === "42501" || r.code === "0A000"), `${fn}: ${r.code} ${r.message}`);
  }
});

// ------------------------------------------------------------------------------------------
// ARTEFACT CHECKS (need the artifacts written by setup.sh)
// ------------------------------------------------------------------------------------------
const haveOut = OUT && existsSync(`${OUT}/snapshot_before.txt`);
test("migration changed no data (fingerprint of every public table, storage and auth is identical)", { skip: !enabled || !haveOut }, () => {
  assert.equal(readFileSync(`${OUT}/snapshot_after.txt`, "utf8"), readFileSync(`${OUT}/snapshot_before.txt`, "utf8"));
});
test("migration left provider (auth/storage) ACLs and every service_role privilege unchanged", { skip: !enabled || !haveOut }, () => {
  const pick = (file, re) => readFileSync(`${OUT}/${file}`, "utf8").split("\n").filter((l) => re.test(l));
  assert.deepEqual(pick("matrix_after.tsv", /^PROVIDER_ACL\t/), pick("matrix_before.tsv", /^PROVIDER_ACL\t/));
  const strip = (l) => l.replace(/\(.*\)/, "");
  const svc = (file) => pick(file, /\tservice_role\t/).map(strip).filter((l) => !/guard_/.test(l));
  assert.deepEqual(svc("matrix_after.tsv"), svc("matrix_before.tsv"));
});

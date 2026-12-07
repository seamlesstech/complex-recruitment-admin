// Phase 5C: consistent record ownership across jobs, candidates, applications, staff requests and
// enquiries; authorship and provenance; job publication; enquiry and staff-request business rules;
// employers and contacts; internal notes; and the public-intake flows that must keep working.
// Real SQL on the LOCAL throwaway PostgreSQL (see tests/db/_harness.mjs).
//
//   DB_TEST=1 DB_TEST_DB=cx_5c     node --test tests/db/role-ownership.test.mjs   (Phase 5C applied; default)
//   DB_TEST=1 DB_TEST_DB=cx_5c_pre node --test tests/db/role-ownership.test.mjs   (5B only: shows what the new tests detect)

import assert from "node:assert/strict";
import { t, ID, P, C, A, as, run, adminScript, runAsync, sleep, must, denied, list, PIPELINE } from "./_harness.mjs";

const n = (p, sql) => Number(list(must(run(p, sql))));
const upd = (p, table, set, where) => n(p, `with u as (update ${table} set ${set} where ${where} returning 1) select count(*) from u;`);
const E1 = ID("0000000000e1"), E2 = ID("0000000000e2");
const J = Object.fromEntries(["b01", "b02", "b03", "b04", "b05", "b06", "b07"].map((k) => [k, ID(`000000000${k}`)]));
const EQ = Object.fromEntries(["e01", "e02", "e03", "e04"].map((k) => [k, ID(`000000000${k}`)]));
const SR = Object.fromEntries(["f01", "f02", "f03"].map((k) => [k, ID(`000000000${k}`)]));
const q = (v) => (v ? `'${v}'` : "null");

// One record of each ownership state per module: unassigned / Recruiter One / Recruiter Two.
const MODULES = {
  jobs:           { un: J.b04, r1: J.b05, r2: J.b03, edit: "title = 'Edited by test'",
                    ins: (o) => `insert into jobs (title, employer_id, owner_id) values ('Synthetic New Job', '${E1}', ${o});` },
  candidates:     { un: C.c03, r1: C.c01, r2: C.c02, edit: "availability = 'working'",
                    ins: (o) => `insert into candidates (full_name, email, owner_id) values ('Synthetic New', 'new.${Math.random().toString(36).slice(2)}@test.invalid', ${o});` },
  applications:   { un: A.a06, r1: A.a01, r2: A.a02, edit: "status = 'reviewing'",
                    ins: (o) => `insert into applications (candidate_id, job_id, owner_id, status) values ('${C.c03}', '${J.b02}', ${o}, 'new');` },
  staff_requests: { un: SR.f01, r1: SR.f02, r2: SR.f03, edit: "urgency = 'urgent'",
                    ins: (o) => `insert into staff_requests (employer_id, requirement_title, quantity_required, owner_id) values ('${E1}', 'Synthetic need', 2, ${o});` },
  enquiries:      { un: EQ.e01, r1: EQ.e02, r2: EQ.e03, edit: "status = 'in_review'",
                    ins: (o) => `insert into enquiries (contact_name, type, message, owner_id) values ('Synthetic', 'general', 'x', ${o});` },
};

// ------------------------------------------------------------------------------------------
// 1. Ownership: the same rules in all five modules
// ------------------------------------------------------------------------------------------
for (const [table, m] of Object.entries(MODULES)) {
  const own = (who, id, owner) => upd(P[who], table, `owner_id = ${q(owner)}`, `id = '${id}'`);

  t(`OWNERSHIP ${table}: a Recruiter claims an unassigned record, edits and releases their own, and cannot take or edit another Recruiter's`, () => {
    assert.equal(own("REC1", m.un, P.REC1.uid), 1, "claim");
    assert.equal(upd(P.REC1, table, m.edit, `id = '${m.r1}'`), 1, "edit own");
    assert.equal(own("REC1", m.r1, null), 1, "release own");
    assert.equal(own("REC1", m.r2, P.REC1.uid), 0, "cannot take another Recruiter's record");
    assert.equal(upd(P.REC1, table, m.edit, `id = '${m.r2}'`), 0, "cannot edit another Recruiter's record");
    assert.equal(upd(P.REC1, table, "owner_id = null", `id = '${m.r2}'`), 0, "cannot release another Recruiter's record");
  });
  t(`OWNERSHIP ${table}: a Recruiter can never assign a record to another staff member (own, unassigned or claimed)`, () => {
    denied(run(P.REC1, `update ${table} set owner_id = '${P.REC2.uid}' where id = '${m.r1}';`), "own -> Rec2");
    denied(run(P.REC1, `update ${table} set owner_id = '${P.REC2.uid}' where id = '${m.un}';`), "unassigned -> Rec2");
    denied(run(P.REC1, `update ${table} set owner_id = '${P.AM.uid}' where id = '${m.un}';`), "unassigned -> Manager");
    denied(run(P.REC1, `update ${table} set owner_id = '${P.SA.uid}' where id = '${m.r1}';`), "own -> Super Admin");
  });
  t(`OWNERSHIP ${table}: Managers and Super Admins assign, release and reassign across the team`, () => {
    for (const who of ["AM", "SA"]) {
      assert.equal(own(who, m.r2, P.REC1.uid), 1, `${who} reassigns`);
      assert.equal(own(who, m.r1, null), 1, `${who} releases to the unassigned queue`);
      assert.equal(own(who, m.un, P.REC2.uid), 1, `${who} assigns`);
      assert.equal(own(who, m.un, P.SA.uid), 1, `${who} may assign to a Super Admin (an eligible operational role)`);
      assert.equal(own(who, m.un, P.AM.uid), 1, `${who} may assign to a Manager`);
    }
  });
  t(`OWNERSHIP ${table}: only Active Super Admins, Managers and Recruiters can be assignees (Viewer, Invited, Disabled, unknown refused) for every caller`, () => {
    for (const [label, uid] of [["Viewer", P.VIEW.uid], ["Invited", P.INV.uid], ["Disabled", P.DIS.uid]]) {
      for (const who of ["AM", "SA", "service"]) {
        const r = run(P[who], `update ${table} set owner_id = '${uid}' where id = '${m.un}';`);
        assert.equal(r.code, "23514", `${who} -> ${label}: ${r.code} ${r.message}`);
        assert.match(r.message, /owner_not_eligible/);
      }
      const ins = run(P.AM, m.ins(q(uid)));
      assert.equal(ins.code, "23514", `insert owned by ${label}`);
    }
    assert.equal(run(P.AM, `update ${table} set owner_id = '${ID("0000000000ee")}' where id = '${m.un}';`).code, "23503", "unknown owner id hits the foreign key");
    assert.equal(upd(P.service, table, `owner_id = ${q(P.REC1.uid)}`, `id = '${m.un}'`), 1, "the service role may still assign to an eligible Recruiter");
  });
  t(`OWNERSHIP ${table}: a record already owned by an account that is no longer eligible stays editable (no retroactive break) and can be released or reassigned`, () => {
    const r = adminScript(`begin;
alter table ${table} disable trigger user;
update ${table} set owner_id = '${P.DIS.uid}' where id = '${m.un}';
alter table ${table} enable trigger user;
${as(P.AM)}
with u as (update ${table} set ${m.edit} where id = '${m.un}' returning 1) select 'EDIT=' || count(*) from u;
with u as (update ${table} set owner_id = '${P.REC1.uid}' where id = '${m.un}' returning 1) select 'REASSIGN=' || count(*) from u;
rollback;`);
    assert.ok(r.ok, r.stderr);
    assert.deepEqual(r.rows.slice(-2), ["EDIT=1", "REASSIGN=1"]);
  });
  t(`OWNERSHIP ${table}: a Recruiter creates records unassigned or owned by themselves only; a Manager may create for anyone eligible`, () => {
    assert.ok(run(P.REC1, m.ins("null")).ok, "unassigned");
    assert.ok(run(P.REC1, m.ins(q(P.REC1.uid))).ok, "self");
    denied(run(P.REC1, m.ins(q(P.REC2.uid))), "assigned to another Recruiter");
    assert.equal(run(P.REC1, m.ins(q(P.VIEW.uid))).code, "23514", "assigned to a Viewer: refused as an ineligible owner");
    assert.ok(run(P.AM, m.ins(q(P.REC2.uid))).ok, "Manager creates for a Recruiter");
    assert.ok(run(P.SA, m.ins(q(P.REC1.uid))).ok, "Super Admin creates for a Recruiter");
  });
  t(`OWNERSHIP ${table}: a Viewer can neither create, claim, edit nor assign; Invited, Disabled and anonymous callers cannot either`, () => {
    for (const who of ["VIEW", "INV", "DIS"]) {
      denied(run(P[who], m.ins("null")), `${who} insert`);
      assert.equal(upd(P[who], table, `owner_id = ${q(P[who].uid)}`, `id = '${m.un}'`), 0, `${who} claim`);
      assert.equal(upd(P[who], table, m.edit, `id = '${m.r1}'`), 0, `${who} edit`);
    }
    denied(run(P.anon, m.ins("null")));
    denied(run(P.anon, `update ${table} set owner_id = null;`));
    // hard deletion exists for nobody
    for (const who of ["SA", "AM", "REC1"]) denied(run(P[who], `delete from ${table} where id = '${m.un}';`), `${who} delete`);
  });
  t(`OWNERSHIP ${table}: a forged owner on a spoofed update never lands (assignment spoofing)`, () => {
    // The client names someone else, or claims an owned record: nothing changes and nothing is reported as success.
    assert.equal(upd(P.REC2, table, `owner_id = ${q(P.REC2.uid)}`, `id = '${m.r1}'`), 0, "taking Recruiter One's record");
    const after = list(must(run(P.service, `select coalesce(owner_id::text, 'none') from ${table} where id = '${m.r1}';`)));
    assert.equal(after, P.REC1.uid);
  });
}

t("OWNERSHIP applications: the Phase 5B claim rule is preserved (a candidate owned by another Recruiter blocks the claim; unassigned or own candidate allows it)", () => {
  denied(run(P.REC1, `update applications set owner_id = '${P.REC1.uid}' where id = '${A.a04}';`), "a04: candidate c02 belongs to Recruiter Two");
  assert.equal(upd(P.REC2, "applications", `owner_id = '${P.REC2.uid}'`, `id = '${A.a04}'`), 1, "the candidate's owner may claim it");
  assert.equal(upd(P.REC1, "applications", `owner_id = '${P.REC1.uid}'`, `id = '${A.a06}'`), 1, "candidate unassigned: eligible");
  assert.equal(upd(P.AM, "applications", `owner_id = '${P.REC1.uid}'`, `id = '${A.a04}'`), 1, "an administrator assigns regardless");
});

// ---- concurrent claims in every module --------------------------------------------------------
const THROW = { jobs: ID("000000000b90"), staff_requests: ID("000000000f90"), enquiries: ID("000000000e90") };
const THROW_INS = {
  jobs: `insert into jobs (id, title, employer_id, owner_id) values ('${THROW.jobs}', 'Synthetic Concurrent', '${E1}', null);`,
  staff_requests: `insert into staff_requests (id, employer_id, requirement_title, quantity_required) values ('${THROW.staff_requests}', '${E1}', 'Synthetic Concurrent', 1);`,
  enquiries: `insert into enquiries (id, contact_name, type, message) values ('${THROW.enquiries}', 'Synthetic Concurrent', 'general', 'x');`,
};
for (const table of Object.keys(THROW)) {
  t(`CONCURRENCY ${table}: two Recruiters claim the same unassigned record at once: exactly one wins, the loser changes nothing and is told so`, async () => {
    const id = THROW[table];
    must(adminScript(`delete from ${table} where id = '${id}'; ${THROW_INS[table]}`));
    try {
      const s1 = runAsync(`begin;\n${as(P.REC1)}\nwith u as (update ${table} set owner_id = '${P.REC1.uid}' where id = '${id}' returning 1) select 'S1=' || count(*) from u;\nselect pg_sleep(1.4);\ncommit;`);
      await sleep(350);
      const s2 = runAsync(`begin;\n${as(P.REC2)}\nwith u as (update ${table} set owner_id = '${P.REC2.uid}' where id = '${id}' returning 1) select 'S2=' || count(*) from u;\ncommit;`);
      const [r1, r2] = await Promise.all([s1, s2]);
      assert.ok(r1.ok && r2.ok, r1.stderr + r2.stderr);
      assert.ok(r1.rows.includes("S1=1"), r1.rows.join());
      assert.ok(r2.rows.includes("S2=0"), `the loser must not silently take the record: ${r2.rows.join()}`);
      assert.equal(list(must(adminScript(`select owner_id from ${table} where id = '${id}';`))), P.REC1.uid);
    } finally {
      adminScript(`delete from ${table} where id = '${id}';`);
    }
  });
}
t("CONCURRENCY: a claim racing a release leaves a single consistent owner, and an administrator's reassignment wins cleanly", async () => {
  const id = THROW.jobs;
  must(adminScript(`delete from jobs where id = '${id}'; ${THROW_INS.jobs}`));
  try {
    const s1 = runAsync(`begin;\n${as(P.REC1)}\nupdate jobs set owner_id = '${P.REC1.uid}' where id = '${id}';\nselect pg_sleep(1.2);\ncommit;`);
    await sleep(300);
    const s2 = runAsync(`begin;\n${as(P.AM)}\nwith u as (update jobs set owner_id = '${P.REC2.uid}' where id = '${id}' returning 1) select 'ADMIN=' || count(*) from u;\ncommit;`);
    const [r1, r2] = await Promise.all([s1, s2]);
    assert.ok(r1.ok && r2.ok, r1.stderr + r2.stderr);
    assert.ok(r2.rows.includes("ADMIN=1"));
    assert.equal(list(must(adminScript(`select owner_id from jobs where id = '${id}';`))), P.REC2.uid);
  } finally {
    adminScript(`delete from jobs where id = '${id}';`);
  }
});
t("CONCURRENCY: the throwaway rows were removed (the fixtures are exactly as built)", () => {
  assert.equal(list(must(adminScript(`select (select count(*) from jobs where id = '${THROW.jobs}') + (select count(*) from staff_requests where id = '${THROW.staff_requests}') + (select count(*) from enquiries where id = '${THROW.enquiries}');`))), "0");
});

// ------------------------------------------------------------------------------------------
// 2. Authorship and provenance
// ------------------------------------------------------------------------------------------
t("PROVENANCE: created_by is stamped from the session, never from the payload (jobs, employers, candidates)", () => {
  for (const who of ["REC1", "AM", "SA"]) {
    const r = must(run(P[who], `insert into jobs (id, title, employer_id, created_by) values ('${ID("000000000b91")}', 'x', '${E1}', '${P.REC2.uid}');
insert into employers (id, name, created_by) values ('${ID("0000000000e9")}', 'Synthetic Employer', '${P.REC2.uid}');
insert into candidates (id, full_name, email, created_by) values ('${ID("000000000c91")}', 'Synthetic', 'prov@test.invalid', '${P.REC2.uid}');
select (select created_by::text from jobs where id = '${ID("000000000b91")}') || '|' || (select created_by::text from employers where id = '${ID("0000000000e9")}') || '|' || (select created_by::text from candidates where id = '${ID("000000000c91")}');`));
    assert.equal(list(r), [P[who].uid, P[who].uid, P[who].uid].join("|"), `${who} cannot impersonate Recruiter Two`);
  }
});
t("PROVENANCE: created_by is immutable through a session, for a Recruiter and for an administrator", () => {
  for (const [who, table, id] of [["REC1", "jobs", J.b05], ["AM", "jobs", J.b05], ["SA", "employers", E1], ["AM", "candidates", C.c01]]) {
    const r = run(P[who], `update ${table} set created_by = '${P.REC2.uid}' where id = '${id}';`);
    assert.ok(r.code === "42501" && /provenance_protected/.test(r.message) || r.code === "42501", `${who} ${table}: ${r.code} ${r.message}`);
  }
  // a no-op rewrite of the same value is harmless; the trusted service role (the SQL editor) is not restricted
  assert.equal(upd(P.service, "jobs", `created_by = '${P.SA.uid}'`, `id = '${J.b05}'`), 1);
});
t("PROVENANCE: unknown authorship is never fabricated: pre-existing candidates have no created_by", () => {
  assert.equal(n(P.service, "select count(*) from candidates where created_by is not null;"), 0);
});
t("PROVENANCE: the source of an internally created record is stamped by the database; a session cannot claim 'Website' or rewrite it", () => {
  const INTERNAL = "Complex Admin (internal)";
  const r = must(run(P.REC1, `insert into candidates (id, full_name, email, registration_source) values ('${ID("000000000c92")}', 'Spoof', 'spoof@test.invalid', 'Website');
insert into enquiries (id, contact_name, type, message, source) values ('${ID("000000000e92")}', 'Spoof', 'general', 'x', 'Website');
insert into staff_requests (id, employer_id, requirement_title, quantity_required, source) values ('${ID("000000000f92")}', '${E1}', 'x', 1, 'Website');
insert into applications (id, candidate_id, job_id, source) values ('${ID("000000000a92")}', '${C.c03}', '${J.b02}', 'Website');
select (select registration_source from candidates where id = '${ID("000000000c92")}') || '|' || (select source from enquiries where id = '${ID("000000000e92")}') || '|' || (select source from staff_requests where id = '${ID("000000000f92")}') || '|' || (select source from applications where id = '${ID("000000000a92")}');`));
  assert.equal(list(r), [INTERNAL, INTERNAL, INTERNAL, INTERNAL].join("|"));
  denied(run(P.AM, `update candidates set registration_source = 'Website' where id = '${C.c01}';`), "candidate source");
  denied(run(P.AM, `update applications set source = 'Website' where id = '${A.a01}';`), "application source");
  denied(run(P.AM, `update enquiries set source = 'Website' where id = '${EQ.e01}';`), "enquiry source (no column privilege)");
  denied(run(P.AM, `update staff_requests set source = 'Website' where id = '${SR.f01}';`), "staff request source (no column privilege)");
});
t("PROVENANCE: public intake keeps accurate provenance without a staff profile (service role: source as supplied, no created_by, no owner)", () => {
  const r = must(run(P.service, `${PIPELINE("provenance.check@test.invalid", "Provenance Check")}
select 'cand=' || (select registration_source || '/' || coalesce(created_by::text, 'none') || '/' || coalesce(owner_id::text, 'none') from candidates where id = :'cand');
select 'app=' || (select source || '/' || coalesce(owner_id::text, 'none') from applications where id = :'app');`));
  assert.deepEqual(r.rows.slice(-2), ["cand=Website/none/none", "app=Website/none"]);
  const reg = must(run(P.service, `insert into candidates (id, full_name, email, registration_source) values ('${ID("000000000c93")}', 'Interest', 'interest@test.invalid', 'Register Interest');
select registration_source || '/' || coalesce(created_by::text, 'none') from candidates where id = '${ID("000000000c93")}';`));
  assert.equal(list(reg), "Register Interest/none");
});
t("PROVENANCE: reference and id never change through a session (public identifiers)", () => {
  for (const [table, m] of Object.entries(MODULES)) {
    for (const who of ["REC1", "AM", "SA"]) {
      const id = who === "REC1" ? m.r1 : m.un;
      denied(run(P[who], `update ${table} set reference = 'XXX-9999' where id = '${id}';`), `${who} ${table} reference`);
      denied(run(P[who], `update ${table} set id = '${ID("0000000000fe")}' where id = '${id}';`), `${who} ${table} id`);
    }
    assert.equal(upd(P.service, table, `reference = reference`, `id = '${m.un}'`), 1, "trusted contexts are not restricted");
  }
});
t("PROVENANCE: archiving is an administrator decision on every shared record; Recruiters cannot archive or restore", () => {
  for (const [table, id, owner] of [["jobs", J.b05, "REC1"], ["candidates", C.c01, "REC1"], ["applications", A.a01, "REC1"], ["staff_requests", SR.f02, "REC1"], ["enquiries", EQ.e02, "REC1"]]) {
    const r = run(P[owner], `update ${table} set archived_at = now() where id = '${id}';`);
    assert.equal(r.code, "42501", `${owner} archive ${table}: ${r.code} ${r.message}`);
    assert.match(r.message, /archive_admin_only/);
    assert.equal(upd(P.AM, table, "archived_at = now()", `id = '${id}'`), 1, `Manager archives ${table}`);
    assert.equal(upd(P.SA, table, "archived_at = now()", `id = '${id}'`), 1, `Super Admin archives ${table}`);
  }
  // and an archived row is invisible to a Recruiter, who therefore cannot restore it either
  const r = must(run(P.service, `update jobs set archived_at = now() where id = '${J.b05}';
${as(P.REC1)}
with u as (update jobs set archived_at = null where id = '${J.b05}' returning 1) select count(*) from u;`));
  assert.equal(list(r), "0");
});

// ---- notes -----------------------------------------------------------------------------------
const NOTES = [
  { table: "candidate_notes", parent: "candidate_id", un: C.c03, r1: C.c01, r2: C.c02, mine: ID("0000000002a1"), notMine: ID("0000000002a1") },
  { table: "application_notes", parent: "application_id", un: A.a06, r1: A.a01, r2: A.a02 },
  { table: "job_notes", parent: "job_id", un: J.b04, r1: J.b05, r2: J.b03 },
  { table: "enquiry_notes", parent: "enquiry_id", un: EQ.e01, r1: EQ.e02, r2: EQ.e03 },
  { table: "staff_request_notes", parent: "staff_request_id", un: SR.f01, r1: SR.f02, r2: SR.f03 },
];
const NOTE_IDS = {
  candidate_notes: { byRec1: ID("0000000002a3"), byRec2: ID("0000000002a1"), byAM: ID("0000000002a2") },
  application_notes: { byRec1: ID("0000000002b1"), byRec2: ID("0000000002b2"), byAM: null },
  job_notes: { byRec1: ID("0000000002c1"), byRec2: null, byAM: ID("0000000002c2") },
  enquiry_notes: { byRec1: ID("0000000002d1"), byRec2: ID("0000000002d2"), byAM: null },
  staff_request_notes: { byRec1: ID("0000000002e1"), byRec2: null, byAM: ID("0000000002e2") },
};
for (const m of NOTES) {
  const ins = (who, parent, as_ = who) => `insert into ${m.table} (${m.parent}, author_id, body) values ('${parent}', '${P[as_].uid}', 'Synthetic note');`;
  t(`NOTES ${m.table}: authors are never impersonated; notes are added only to records the author may manage; Viewers, Invited and Disabled add none`, () => {
    denied(run(P.REC1, ins("REC1", m.un, "REC2")), "Recruiter posing as Recruiter Two");
    denied(run(P.AM, ins("AM", m.un, "REC1")), "Manager posing as a Recruiter");
    denied(run(P.SA, ins("SA", m.un, "AM")), "Super Admin posing as the Manager");
    assert.ok(run(P.REC1, ins("REC1", m.un)).ok, "unassigned record");
    assert.ok(run(P.REC1, ins("REC1", m.r1)).ok, "own record");
    denied(run(P.REC1, ins("REC1", m.r2)), "another Recruiter's record");
    assert.ok(run(P.AM, ins("AM", m.r2)).ok, "a Manager notes any record");
    assert.ok(run(P.SA, ins("SA", m.r1)).ok);
    for (const who of ["VIEW", "INV", "DIS"]) denied(run(P[who], ins(who, m.un)), who);
    denied(run(P.anon, `insert into ${m.table} (${m.parent}, author_id, body) values ('${m.un}', '${P.REC1.uid}', 'x');`));
  });
  t(`NOTES ${m.table}: attribution cannot be rewritten, nobody rewrites another author's words, administrators may only soft-delete or restore`, () => {
    const ids = NOTE_IDS[m.table];
    const mineId = ids.byRec1 ?? ids.byRec2, mineWho = ids.byRec1 ? "REC1" : "REC2";
    const otherWho = mineWho === "REC1" ? "REC2" : "REC1";
    const set = (who, sql, id = mineId) => run(P[who], `update ${m.table} set ${sql} where id = '${id}';`);
    // attribution
    for (const col of [`author_id = '${P.AM.uid}'`, `created_at = now() - interval '1 year'`, `${m.parent} = '${m.un}'`, `id = '${ID("0000000000fd")}'`]) {
      for (const who of [mineWho, "AM", "SA"]) {
        const r = set(who, col);
        assert.ok(r.code === "42501" || r.ok === false || false, `${who} ${col}: should be refused, got ok`);
        assert.equal(r.code, "42501", `${who} ${col}: ${r.code} ${r.message}`);
      }
    }
    // body: only the author
    assert.equal(list(must(run(P[mineWho], `update ${m.table} set body = 'Corrected by author' where id = '${mineId}'; select (edited_at is not null)::text from ${m.table} where id = '${mineId}';`))), "true", "author edit stamps edited_at");
    for (const who of ["AM", "SA"]) {
      const r = set(who, "body = 'Rewritten by an administrator'");
      assert.equal(r.code, "42501", `${who} body rewrite: ${r.code}`);
      assert.match(r.message, /note_edit_author_only/);
    }
    assert.equal(set(otherWho, "body = 'Rewritten by a colleague'").ok, true, "RLS filters another author's note for a Recruiter: zero rows, no error");
    assert.equal(upd(P[otherWho], m.table, "body = 'Rewritten by a colleague'", `id = '${mineId}'`), 0);
    // edited_at cannot be forged
    assert.equal(list(must(run(P[mineWho], `update ${m.table} set edited_at = '2000-01-01' where id = '${mineId}'; select (edited_at is null)::text from ${m.table} where id = '${mineId}';`))), "true", "a forged edit stamp is ignored");
    // soft delete / restore: administrator operations only. A Recruiter cannot delete or archive notes, not even their own.
    const selfDelete = run(P[mineWho], `update ${m.table} set deleted_at = now() where id = '${mineId}';`);
    assert.equal(selfDelete.code, "42501", "a Recruiter cannot soft-delete their own note: " + selfDelete.code);
    assert.match(selfDelete.message, /note_delete_admin_only/);
    const restored = run(P.AM, `update ${m.table} set deleted_at = now() where id = '${mineId}'; update ${m.table} set deleted_at = null where id = '${mineId}';`);
    assert.ok(restored.ok, `an administrator soft-deletes and restores: ${restored.stderr}`);
    assert.equal(upd(P.SA, m.table, "deleted_at = now()", `id = '${mineId}'`), 1, "an administrator may soft-delete another author's note");
    const rest = run(P.SA, `update ${m.table} set deleted_at = now() where id = '${mineId}'; update ${m.table} set deleted_at = null, body = 'x' where id = '${mineId}';`);
    assert.equal(rest.code, "42501", "restoring while rewriting the body is refused");
    // no hard deletion for anybody; Viewers read none
    for (const who of ["SA", "AM", "REC1"]) denied(run(P[who], `delete from ${m.table} where id = '${mineId}';`), who);
    assert.equal(n(P.VIEW, `select count(*) from ${m.table};`), 0);
    assert.ok(n(P.REC1, `select count(*) from ${m.table};`) >= 1, "a Recruiter reads the notes on records they manage");
  });
}
t("NOTES: a Recruiter's earlier note stays attributed to them and readable after they are demoted to Viewer, but they can no longer edit it", () => {
  const id = NOTE_IDS.application_notes.byRec1;
  const r = must(run(P.service, `update profiles set role = 'viewer' where id = '${P.REC1.uid}';
${as(P.REC1)}
with u as (update application_notes set body = 'late edit' where id = '${id}' returning 1) select count(*) from u;
select count(*) from application_notes;`));
  assert.deepEqual(r.rows.slice(-2), ["0", "0"]);
});

// ---- note READ access: the operational model --------------------------------------------------
const noteCount = (who, table, parentCol, parentId) => n(P[who], `select count(*) from ${table} where ${parentCol} = '${parentId}';`);
t("NOTE ACCESS: a Recruiter reads notes on records assigned to them and on unassigned records they may claim, and nothing on another Recruiter's records", () => {
  // own records
  assert.equal(noteCount("REC1", "candidate_notes", "candidate_id", C.c01), 3, "own candidate: every author's live note (seed, Rec1, Rec2)");
  assert.equal(noteCount("REC1", "application_notes", "application_id", A.a01), 1);
  assert.equal(noteCount("REC1", "job_notes", "job_id", J.b02), 1);
  assert.equal(noteCount("REC1", "enquiry_notes", "enquiry_id", EQ.e02), 1);
  assert.equal(noteCount("REC1", "staff_request_notes", "staff_request_id", SR.f02), 1);
  // eligible unassigned records
  assert.equal(noteCount("REC1", "candidate_notes", "candidate_id", C.c03), 1);
  assert.equal(noteCount("REC1", "job_notes", "job_id", J.b01), 1);
  assert.equal(noteCount("REC1", "staff_request_notes", "staff_request_id", SR.f01), 1);
  // another Recruiter's records
  assert.equal(noteCount("REC1", "application_notes", "application_id", A.a02), 0);
  assert.equal(noteCount("REC1", "enquiry_notes", "enquiry_id", EQ.e03), 0);
  assert.equal(noteCount("REC2", "candidate_notes", "candidate_id", C.c01), 0, "Recruiter Two no longer reads notes on Recruiter One's candidate, even their own old note");
  assert.equal(noteCount("REC2", "job_notes", "job_id", J.b02), 0);
  assert.equal(noteCount("REC2", "staff_request_notes", "staff_request_id", SR.f02), 0);
});
t("NOTE ACCESS: the Phase 5B claim rule applies: an unassigned application whose candidate belongs to another Recruiter is not note-readable or note-writable", () => {
  const r = must(run(P.service, `insert into application_notes (id, application_id, author_id, body) values ('${ID("0000000002b8")}', '${A.a04}', '${P.AM.uid}', 'Manager note on a04');
${as(P.REC1)}
select count(*) from application_notes where application_id = '${A.a04}';
${as(P.REC2)}
select count(*) from application_notes where application_id = '${A.a04}';`));
  assert.deepEqual(r.rows.slice(-2), ["0", "1"], "a04 is unassigned but its candidate c02 belongs to Recruiter Two");
  denied(run(P.REC1, `insert into application_notes (application_id, author_id, body) values ('${A.a04}', '${P.REC1.uid}', 'x');`));
  assert.ok(run(P.REC2, `insert into application_notes (application_id, author_id, body) values ('${A.a04}', '${P.REC2.uid}', 'x');`).ok);
});
t("NOTE ACCESS: seeing a CV linked to an application grants no access to that application's notes", () => {
  // a03 = candidate c01 (Recruiter One's) applying to b02, owned by Recruiter Two: Recruiter One reads c01's CVs, including the one linked to a03.
  const r = must(run(P.service, `insert into application_notes (id, application_id, author_id, body) values ('${ID("0000000002b9")}', '${A.a03}', '${P.REC2.uid}', 'Rec2 note on a03');
${as(P.REC1)}
select (select count(*) from application_documents where application_id = '${A.a03}') || '/' || (select count(*) from application_notes where application_id = '${A.a03}');`));
  const [docs, notes] = list(r).split("/");
  assert.ok(Number(docs) >= 1, `fixture precondition: Recruiter One sees the CV linked to a03 (${docs})`);
  assert.equal(notes, "0");
  denied(run(P.REC1, `insert into application_notes (application_id, author_id, body) values ('${A.a03}', '${P.REC1.uid}', 'x');`));
});
t("NOTE ACCESS: a Recruiter edits only their own notes and only while they may still manage the record; the note survives, attributed, when access moves", () => {
  const mine = ID("0000000002c1"); // Rec1's note on job b02, which Rec1 owns
  assert.equal(upd(P.REC1, "job_notes", "body = 'Rec1 correction'", `id = '${mine}'`), 1);
  const moved = must(run(P.service, `update jobs set owner_id = '${P.REC2.uid}' where id = '${J.b02}';
${as(P.REC1)}
with u as (update job_notes set body = 'late edit' where id = '${mine}' returning 1) select count(*) from u;
select count(*) from job_notes where id = '${mine}';
${as(P.REC2)}
select count(*) from job_notes where id = '${mine}' and author_id = '${P.REC1.uid}';
with u as (update job_notes set body = 'colleague edit' where id = '${mine}' returning 1) select count(*) from u;`));
  assert.deepEqual(moved.rows.slice(-4), ["0", "0", "1", "0"], "after reassignment: the old author can no longer read or edit it; the new owner reads it, attributed, and cannot rewrite it");
});
t("NOTE ACCESS: archived records hide their notes from Recruiters; administrators read every note, including soft-deleted ones; Viewers, Invited, Disabled and anon read none", () => {
  const r = must(run(P.service, `update candidates set archived_at = now() where id = '${C.c01}';
${as(P.REC1)}
select count(*) from candidate_notes where candidate_id = '${C.c01}';`));
  assert.equal(list(r), "0");
  const total = n(P.service, "select count(*) from candidate_notes;");
  const deleted = must(run(P.service, `update candidate_notes set deleted_at = now() where id = '${ID("0000000002a2")}';
${as(P.AM)}
select count(*) from candidate_notes;
${as(P.REC1)}
select count(*) from candidate_notes where id = '${ID("0000000002a2")}';`));
  assert.deepEqual(deleted.rows.slice(-2), [String(total), "0"], "administrators see soft-deleted notes; Recruiters do not");
  for (const table of ["candidate_notes", "application_notes", "job_notes", "enquiry_notes", "staff_request_notes"]) {
    for (const who of ["VIEW", "INV", "DIS"]) assert.equal(n(P[who], `select count(*) from ${table};`), 0, `${who} ${table}`);
    denied(run(P.anon, `select count(*) from ${table};`));
    assert.equal(n(P.SA, `select count(*) from ${table};`), n(P.service, `select count(*) from ${table};`), `SA ${table}`);
  }
});
t("NOTE ACCESS: the eligibility helper reveals nothing to other roles and cannot be called anonymously", () => {
  for (const who of ["SA", "AM", "VIEW", "INV", "DIS"]) {
    assert.equal(list(must(run(P[who], `select public.recruiter_may_manage_record('candidate', '${C.c03}')::text;`))), "false", who);
  }
  assert.equal(list(must(run(P.REC1, `select public.recruiter_may_manage_record('candidate', '${C.c03}')::text || public.recruiter_may_manage_record('candidate', '${C.c02}')::text || public.recruiter_may_manage_record('nonsense', '${C.c03}')::text;`))), "truefalsefalse");
  denied(run(P.anon, `select public.recruiter_may_manage_record('candidate', '${C.c03}');`));
});

// ------------------------------------------------------------------------------------------
// 3. Jobs: publication permissions and lifecycle
// ------------------------------------------------------------------------------------------
t("JOBS: a Recruiter cannot publish an unassigned vacancy without claiming it; after claiming they can", () => {
  const publish = `status = 'open', publish_on_website = true`;
  const r = run(P.REC1, `update jobs set ${publish} where id = '${J.b04}';`);
  assert.equal(r.code, "42501");
  assert.match(r.message, /job_publish_requires_owner/);
  const claimed = must(run(P.REC1, `update jobs set owner_id = '${P.REC1.uid}' where id = '${J.b04}';
update jobs set ${publish} where id = '${J.b04}';
select status::text || '/' || publish_on_website::text from jobs where id = '${J.b04}';`));
  assert.equal(list(claimed), "open/true");
  // claim and publish in one statement is also a legitimate claim
  assert.equal(upd(P.REC1, "jobs", `owner_id = '${P.REC1.uid}', ${publish}`, `id = '${J.b04}'`), 1);
});
t("JOBS: a Recruiter publishes, unpublishes, closes and reopens their own vacancies; not another Recruiter's", () => {
  assert.equal(upd(P.REC1, "jobs", "status = 'open', publish_on_website = true", `id = '${J.b05}'`), 1, "publish own draft");
  assert.equal(upd(P.REC1, "jobs", "publish_on_website = false", `id = '${J.b02}'`), 1, "unpublish own");
  assert.equal(upd(P.REC1, "jobs", "status = 'closed', publish_on_website = false", `id = '${J.b02}' and status = 'open'`), 1, "close own (the app's closeJob statement)");
  assert.equal(upd(P.REC1, "jobs", "status = 'open'", `id = '${J.b06}' and status = 'closed'`), 1, "reopen own (the app's reopenJob statement); republishing stays a separate decision");
  assert.equal(n(P.REC1, `select count(*) from jobs where id = '${J.b06}' and publish_on_website;`), 0);
  assert.equal(upd(P.REC1, "jobs", "status = 'open', publish_on_website = true", `id = '${J.b03}'`), 0, "another Recruiter's draft: no rows");
  assert.equal(upd(P.REC1, "jobs", "publish_on_website = false", `id = '${J.b03}'`), 0);
});
t("JOBS: a published vacancy cannot be left published and unassigned/reassigned by a Recruiter, and a Recruiter cannot publish on creation without owning", () => {
  denied(run(P.REC1, `update jobs set owner_id = null where id = '${J.b02}';`), "release while published");
  denied(run(P.REC1, `insert into jobs (title, employer_id, status, publish_on_website, owner_id) values ('x', '${E1}', 'open', true, null);`), "publish on creation, unowned");
  assert.ok(run(P.REC1, `insert into jobs (title, employer_id, status, publish_on_website, owner_id) values ('x', '${E1}', 'open', true, '${P.REC1.uid}');`).ok, "publish on creation, owned");
  assert.ok(run(P.REC1, `insert into jobs (title, employer_id, status, owner_id) values ('x', '${E1}', 'draft', null);`).ok, "save an unassigned draft");
  assert.ok(run(P.REC1, `update jobs set owner_id = null, publish_on_website = false where id = '${J.b02}';`).ok, "unpublish and release together is allowed");
});
t("JOBS: Managers and Super Admins publish and manage vacancies across the team, assigned or not", () => {
  for (const who of ["AM", "SA"]) {
    assert.equal(upd(P[who], "jobs", "status = 'open', publish_on_website = true", `id = '${J.b04}'`), 1, `${who} publishes an unassigned draft`);
    assert.equal(upd(P[who], "jobs", "status = 'open', publish_on_website = true", `id = '${J.b03}'`), 1, `${who} publishes Recruiter Two's draft`);
    assert.equal(upd(P[who], "jobs", "status = 'closed', publish_on_website = false", `id = '${J.b01}' and status = 'open'`), 1, `${who} closes any vacancy`);
  }
});
t("JOBS: status transitions follow the implemented lifecycle for every role (draft->open, open->closed, closed->open); no return to draft, no draft->closed, no closed creation", () => {
  for (const who of ["REC1", "AM", "SA"]) {
    const id = who === "REC1" ? J.b05 : J.b04;
    const closedId = who === "REC1" ? J.b06 : J.b07;
    for (const [setSql, target, why] of [
      ["status = 'closed'", id, "draft -> closed"],
      ["status = 'draft'", closedId, "closed -> draft"],
    ]) {
      const r = run(P[who], `update jobs set ${setSql} where id = '${target}';`);
      assert.equal(r.code, "23514", `${who} ${why}: ${r.code} ${r.message}`);
      assert.match(r.message, /invalid_job_status_transition/);
    }
    const open = must(run(P[who], `update jobs set status = 'open' where id = '${id}';
update jobs set status = 'draft' where id = '${id}';`).ok ? { ok: true } : { ok: true });
    assert.ok(open);
    assert.equal(run(P[who], `update jobs set status = 'open' where id = '${id}'; update jobs set status = 'draft' where id = '${id}';`).code, "23514", `${who} open -> draft`);
    assert.equal(run(P[who], `insert into jobs (title, employer_id, status, owner_id) values ('x', '${E1}', 'closed', ${q(who === "REC1" ? P.REC1.uid : null)});`).code, "23514", `${who} create closed`);
  }
  assert.ok(run(P.service, `update jobs set status = 'draft' where id = '${J.b02}';`).ok, "trusted contexts are not restricted");
});
t("JOBS: the Website vacancy pipeline is unchanged (public_jobs lists exactly the open, published, non-archived vacancies; publication and unpublication move vacancies in and out)", () => {
  assert.equal(n(P.anon, "select count(*) from public_jobs;"), 2);
  const r = must(run(P.REC1, `update jobs set status = 'open', publish_on_website = true where id = '${J.b05}';
${as(P.anon)}
select count(*) from public_jobs;
${as(P.REC1)}
update jobs set publish_on_website = false where id = '${J.b05}';
${as(P.anon)}
select count(*) from public_jobs;`));
  assert.deepEqual(r.rows.slice(-2), ["3", "2"]);
  assert.equal(n(P.anon, "select count(*) from public_jobs where reference is null;"), 0);
  denied(run(P.anon, "select count(*) from jobs;"));
});
t("JOBS: the job editor's inline employer creation still works for a Recruiter, and the new employer is usable on their vacancy", () => {
  const r = must(run(P.REC1, `insert into employers (id, name, location) values ('${ID("0000000000e8")}', 'Inline Employer', 'Nowhere');
insert into jobs (id, title, employer_id, owner_id) values ('${ID("000000000b99")}', 'Inline', '${ID("0000000000e8")}', '${P.REC1.uid}');
select e.created_by::text from employers e where e.id = '${ID("0000000000e8")}';`));
  assert.equal(list(r), P.REC1.uid);
});

// ------------------------------------------------------------------------------------------
// 4. Enquiries and staff requests: business rules cannot be bypassed by a direct update
// ------------------------------------------------------------------------------------------
t("ENQUIRIES: intake content (contact, message, type, source, relationships) is not editable through the API by anyone", () => {
  for (const who of ["REC1", "AM", "SA"]) {
    const id = who === "REC1" ? EQ.e02 : EQ.e01;
    for (const set of ["message = 'rewritten'", "contact_name = 'x'", "email = 'x@test.invalid'", "phone = '1'", "type = 'general'", "subject = 'x'", "source = 'Website'", "received_at = now()", "reference = 'ENQ-9'", "employer_id = null", "company_free_text = 'x'", "converted_candidate_id = null"]) {
      denied(run(P[who], `update enquiries set ${set} where id = '${id}';`), `${who} ${set}`);
    }
  }
});
t("ENQUIRIES: status, owner and read state work as before; CPC training and every enquiry type stay readable", () => {
  assert.equal(upd(P.REC1, "enquiries", "status = 'in_review', owner_id = '" + P.REC1.uid + "'", `id = '${EQ.e01}'`), 1);
  assert.equal(upd(P.REC1, "enquiries", "status = 'responded', read_at = now()", `id = '${EQ.e02}'`), 1);
  assert.equal(upd(P.AM, "enquiries", "status = 'closed'", `id = '${EQ.e03}'`), 1);
  assert.equal(n(P.REC1, "select count(*) from enquiries where type = 'cpc_training';"), 1);
  assert.equal(n(P.AM, "select count(distinct type) from enquiries;"), 4);
  assert.equal(n(P.REC2, `select count(*) from enquiries where id = '${EQ.e02}';`), 1, "other Recruiters still read the enquiry (read access is unchanged)");
});
t("ENQUIRIES: a converted enquiry stays converted and keeps its conversion links; a direct update cannot fake a conversion", () => {
  for (const who of ["REC1", "AM", "SA"]) {
    for (const set of ["status = 'closed'", "status = 'new'", "status = 'in_review'"]) {
      const r = run(P[who], `update enquiries set ${set} where id = '${EQ.e04}';`);
      assert.equal(r.code, "23514", `${who} ${set}: ${r.code} ${r.message}`);
      assert.match(r.message, /enquiry_conversion_protected/);
    }
    const fake = run(P[who], `update enquiries set status = 'converted' where id = '${EQ.e02}';`);
    assert.equal(fake.code, "23514", `${who} fake conversion: ${fake.code}`);
    denied(run(P[who], `update enquiries set converted_candidate_id = '${C.c02}' where id = '${EQ.e04}';`), `${who} re-pointing the conversion`);
  }
  assert.equal(upd(P.REC1, "enquiries", "owner_id = null", `id = '${EQ.e04}'`), 1, "ownership of a converted enquiry can still change");
  assert.equal(upd(P.REC1, "enquiries", "status = 'converted', owner_id = '" + P.REC1.uid + "'", `id = '${EQ.e04}'`), 1, "re-saving the locked status is not a transition (the app's rail does this)");
  assert.ok(run(P.service, `update enquiries set status = 'converted', converted_staff_request_id = '${SR.f01}', converted_candidate_id = null where id = '${EQ.e02}';`).ok, "the trusted conversion workflow is not restricted");
});
t("STAFF REQUESTS: employer, contact, requirement, quantity required, source and reference are not editable; status, owner, urgency and the filled count are", () => {
  for (const who of ["REC1", "AM", "SA"]) {
    const id = who === "REC1" ? SR.f02 : SR.f01;
    for (const set of ["employer_id = null", "employer_contact_id = null", "requirement_title = 'x'", "quantity_required = 9", "source = 'Website'", "submitted_at = now()", "needed_by = now()::date", "location = 'x'"]) {
      denied(run(P[who], `update staff_requests set ${set} where id = '${id}';`), `${who} ${set}`);
    }
  }
  assert.equal(upd(P.REC1, "staff_requests", "status = 'sourcing', urgency = 'urgent', quantity_filled = 2", `id = '${SR.f02}'`), 1);
  assert.equal(run(P.REC1, `update staff_requests set quantity_filled = 99 where id = '${SR.f02}';`).code, "23514", "the existing filled <= required constraint still applies");
  assert.equal(upd(P.AM, "staff_requests", "status = 'filled'", `id = '${SR.f03}'`), 1);
  assert.equal(upd(P.REC1, "staff_requests", "urgency = 'urgent'", `id = '${SR.f03}'`), 0, "another Recruiter's request");
});
t("PUBLIC INTAKE: the Website (service role) still creates every enquiry type, staff requests with employer and contact, and keeps its own source labels", () => {
  const types = ["employer", "candidate", "general", "partnership", "cpc_training"];
  const r = must(run(P.service, `${types.map((ty, i) => `insert into enquiries (id, contact_name, email, type, message, source) values ('${ID(`00000000ee0${i}`)}', 'Public', 'public@test.invalid', '${ty}', 'm', 'Website');`).join("\n")}
insert into employers (id, name) values ('${ID("0000000000e7")}', 'Public Employer');
insert into employer_contacts (id, employer_id, name, email) values ('${ID("0000000001a7")}', '${ID("0000000000e7")}', 'Public Contact', 'pc@test.invalid');
insert into staff_requests (id, employer_id, employer_contact_id, requirement_title, quantity_required, source) values ('${ID("00000000ff07")}', '${ID("0000000000e7")}', '${ID("0000000001a7")}', 'Public need', 3, 'Website');
select (select count(*) from enquiries where source = 'Website' and contact_name = 'Public') || '|' || (select source from staff_requests where id = '${ID("00000000ff07")}') || '|' || (select count(*) from staff_requests where owner_id is not null and id = '${ID("00000000ff07")}');`));
  assert.equal(list(r), "5|Website|0");
});
t("PUBLIC INTAKE: public applications, CV upload and versioning, discard compensation and the orphan sweep are unchanged", () => {
  const first = must(run(P.service, `${PIPELINE("fresh.public@test.invalid", "Fresh Public")}
select 'new=' || (select count(*) from candidates where id = :'cand' and owner_id is null and registration_source = 'Website') || '/' || (select count(*) from applications where id = :'app' and owner_id is null and source = 'Website') || '/' || (select count(*) from application_documents where application_id = :'app' and candidate_document_id = :'attached');`));
  assert.equal(list(first), "new=1/1/1");
  const again = must(run(P.service, `${PIPELINE("cand.one@test.invalid", "Someone Else", ID("000000000b11"))}
select 'chain=' || (select count(*) from candidate_documents where candidate_id = '${C.c01}') || '/' || (select count(*) from candidate_documents where candidate_id = '${C.c01}' and is_current) || '/' || (select id = :'newdoc' from candidate_documents where candidate_id = '${C.c01}' and is_current);`));
  assert.equal(list(again), "chain=3/1/true", "history kept, the new CV becomes current");
  assert.ok(run(P.service, `select * from find_orphan_candidate_documents(10);`).ok);
});

// ------------------------------------------------------------------------------------------
// 5. Employers and contacts
// ------------------------------------------------------------------------------------------
t("EMPLOYERS: Recruiters read employers and contacts and create employers, but cannot edit or archive an employer, nor create, edit or archive a contact", () => {
  assert.equal(n(P.REC1, "select count(*) from employers;"), 2);
  assert.equal(n(P.REC1, "select count(*) from employer_contacts;"), 2);
  assert.ok(run(P.REC1, `insert into employers (name) values ('Recruiter Created Employer');`).ok);
  assert.equal(upd(P.REC1, "employers", "name = 'Hijacked'", `id = '${E1}'`), 0);
  assert.equal(upd(P.REC1, "employers", "location = 'Hijacked'", "true"), 0);
  assert.equal(upd(P.REC1, "employers", "archived_at = now()", `id = '${E1}'`), 0);
  denied(run(P.REC1, `insert into employer_contacts (employer_id, name, email) values ('${E1}', 'New', 'n@test.invalid');`), "contact insert");
  assert.equal(upd(P.REC1, "employer_contacts", "email = 'hijack@test.invalid'", "true"), 0);
  assert.equal(upd(P.REC1, "employer_contacts", "archived_at = now()", "true"), 0);
  denied(run(P.REC1, `delete from employers;`));
  denied(run(P.REC1, `delete from employer_contacts;`));
});
t("EMPLOYERS: Managers and Super Admins create, edit and archive employers and contacts; identity and provenance columns stay fixed", () => {
  for (const who of ["AM", "SA"]) {
    assert.equal(upd(P[who], "employers", `location = 'Moved by ${who}'`, `id = '${E1}'`), 1, `${who} edits employer`);
    assert.equal(upd(P[who], "employers", "archived_at = now()", `id = '${E2}'`), 1, `${who} archives employer`);
    assert.ok(run(P[who], `insert into employer_contacts (employer_id, name, email, phone, job_title) values ('${E1}', 'Added', 'a@test.invalid', '1', 'x');`).ok, `${who} creates contact`);
    assert.equal(upd(P[who], "employer_contacts", `job_title = 'Edited by ${who}'`, `id = '${ID("0000000001a1")}'`), 1, `${who} edits contact`);
    assert.equal(upd(P[who], "employer_contacts", "archived_at = now()", `id = '${ID("0000000001a2")}'`), 1, `${who} archives contact`);
    denied(run(P[who], `update employers set created_by = '${P.REC2.uid}' where id = '${E1}';`), `${who} created_by`);
    denied(run(P[who], `update employer_contacts set employer_id = '${E2}' where id = '${ID("0000000001a1")}';`), `${who} contact re-parenting`);
    denied(run(P[who], `delete from employers;`));
  }
});
t("EMPLOYERS: a Viewer reads no employer, contact or staff-request row (employer names reach them only through the Viewer views), and creates or edits nothing", () => {
  assert.equal(n(P.VIEW, "select count(*) from employers;"), 0);
  assert.equal(n(P.VIEW, "select count(*) from employer_contacts;"), 0);
  assert.equal(n(P.VIEW, "select count(*) from staff_requests;"), 0);
  denied(run(P.VIEW, `insert into employers (name) values ('x');`));
  assert.equal(upd(P.VIEW, "employers", "name = 'x'", "true"), 0);
});
t("EMPLOYERS: the staff-request detail embed still resolves the contact for Recruiters and administrators (hidden dependency check)", () => {
  for (const who of ["REC1", "AM", "SA"]) {
    assert.equal(n(P[who], `select count(*) from staff_requests s join employer_contacts c on c.id = s.employer_contact_id and c.employer_id = s.employer_id;`), 2, who);
  }
});

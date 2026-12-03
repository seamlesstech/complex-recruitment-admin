// Phase 5B preflight: can a Recruiter acquire document access through an artificial or manipulated
// candidate / application relationship?  Local, synthetic data only (see tests/db/_harness.mjs).
//
//   DB_TEST=1 DB_TEST_DB=cx_5bfx     node --test tests/db/ownership-integrity.test.mjs   (Phase 5B applied)
//   DB_TEST=1 DB_TEST_DB=cx_5bfx_pre node --test tests/db/ownership-integrity.test.mjs   (5A only: shows what is reproducible)
//
// Section R documents residual behaviour that is true by design and is asserted on purpose, so a
// future change that alters it is noticed. Section F are the integrity protections. Section C uses
// real concurrent sessions against committed throwaway rows that are removed afterwards.

import assert from "node:assert/strict";
import {
  t, ID, P, C, A, Dn, as, run, adminScript, runAsync, sleep, must, denied, list, updated, claim, docs, objects, PIPELINE, DB,
} from "./_harness.mjs";

const VICTIM = "victim.one@test.invalid";

// ------------------------------------------------------------------------------------------
// R. Reproduction of the email-matching risk, and why it is not a wider exposure than claiming
// ------------------------------------------------------------------------------------------
t("R1 (reproducible): a Recruiter who pre-registers a candidate with a third party's email receives that person's next Website CV", () => {
  const pre = `${as(P.REC1)}\ninsert into candidates (full_name, email, owner_id) values ('Pre Registered', '${VICTIM}', '${P.REC1.uid}');\n`;
  const r = must(run(P.REC1, `${pre}${PIPELINE(VICTIM, "Victim One")}
${as(P.REC1)}
select count(*) from candidate_documents where id = :'newdoc';`));
  assert.equal(list(r), "1", "the pre-registering Recruiter reads the CV (candidate-level access)");
  const other = must(run(P.REC1, `${pre}${PIPELINE(VICTIM, "Victim One")}
${as(P.REC2)}
select count(*) from candidate_documents where id = :'newdoc';`));
  assert.equal(list(other), "0", "no other Recruiter does");
});
t("R2: the same CV is reachable with NO pre-registration, simply by claiming the unassigned Website application (the intended workflow)", () => {
  const r = must(run(P.service, `${PIPELINE(VICTIM, "Victim One")}
${as(P.REC1)}
update applications set owner_id = '${P.REC1.uid}' where id = :'app';
select count(*) from candidate_documents where id = :'newdoc';`));
  assert.equal(list(r), "1", "claiming an unassigned application opens exactly its CV: pre-registration adds no new capability");
});
t("R3 (Website dependency, not a staff permission): an unverified email match attaches a new CV to an existing candidate and supersedes the current one, but never overwrites profile data and never deletes history", () => {
  const r = must(run(P.service, `${PIPELINE("cand.one@test.invalid", "Someone Else")}
select 'name=' || full_name || ',phone=' || phone from candidates where id = '${C.c01}';
select 'old_kept=' || (select count(*) from candidate_documents where id in ('${Dn("d00")}','${Dn("d01")}'));
select 'current_is_new=' || (select id = :'newdoc' from candidate_documents where candidate_id = '${C.c01}' and is_current);`));
  assert.deepEqual(r.rows.slice(-3), ["name=Test Candidate One,phone=0000 000001", "old_kept=2", "current_is_new=true"]);
});
t("R4: a Recruiter does not get the new CV of a candidate assigned to another Recruiter merely because the email matched", () => {
  const r = must(run(P.service, `${PIPELINE("cand.two@test.invalid", "Test Candidate Two")}
${as(P.REC1)}
select count(*) from candidate_documents where id = :'newdoc';`));
  assert.equal(list(r), "0");
});

// ------------------------------------------------------------------------------------------
// F. Integrity protections
// ------------------------------------------------------------------------------------------
t("F1: a Recruiter may create a candidate unassigned or assigned to themselves, never assigned to someone else", () => {
  const ins = (owner) => `insert into candidates (full_name, email, owner_id) values ('Synthetic New', 'new.${owner ? "o" : "n"}@test.invalid', ${owner ? `'${owner}'` : "null"});`;
  assert.ok(run(P.REC1, ins(null)).ok);
  assert.ok(run(P.REC1, ins(P.REC1.uid)).ok);
  denied(run(P.REC1, ins(P.REC2.uid)), "assign a new candidate to another recruiter");
  denied(run(P.REC2, ins(P.REC1.uid)), "assign a new candidate to another recruiter");
  assert.ok(run(P.AM, ins(P.REC2.uid)).ok, "the admin tier may assign to any active member");
  assert.ok(run(P.SA, ins(P.REC1.uid)).ok);
});
t("F2: a record can only be assigned to an ACTIVE Super Admin, Manager or Recruiter: Viewer, Disabled, Invited and unknown ids are refused, whoever asks", () => {
  for (const who of ["AM", "SA", "service"]) {
    for (const owner of [P.DIS.uid, P.INV.uid, P.VIEW.uid]) {
      const r = run(P[who], `update candidates set owner_id = '${owner}' where id = '${C.c03}';`);
      assert.equal(r.code, "23514", `${who} -> ${owner}: ${r.code} ${r.message}`);
      assert.match(r.message, /owner_not_eligible/);
      const a = run(P[who], `update applications set owner_id = '${owner}' where id = '${A.a04}';`);
      assert.equal(a.code, "23514", `${who} app -> ${owner}: ${a.code} ${a.message}`);
    }
    assert.equal(run(P[who], `update candidates set owner_id = '${ID("0000000000ff")}' where id = '${C.c03}';`).code, "23503", "unknown id");
  }
  for (const owner of [P.DIS.uid, P.INV.uid, P.VIEW.uid]) {
    assert.equal(run(P.AM, `insert into candidates (full_name, owner_id) values ('Synthetic', '${owner}');`).code, "23514");
    assert.equal(run(P.service, `insert into applications (candidate_id, job_id, owner_id, status) values ('${C.c03}', '${ID("000000000b03")}', '${owner}', 'new');`).code, "23514");
  }
  // eligible assignees: active Super Admin, Manager and Recruiter
  for (const owner of [P.SA.uid, P.AM.uid, P.REC1.uid, P.REC2.uid]) {
    assert.ok(run(P.AM, `update candidates set owner_id = '${owner}' where id = '${C.c03}';`).ok, owner);
    assert.ok(run(P.AM, `update applications set owner_id = '${owner}' where id = '${A.a04}';`).ok, owner);
  }
});
t("F2c: a Recruiter demoted to Viewer can no longer be assigned anything, yet the records they already own stay editable by administrators", () => {
  const demote = `${as(P.service)}\nupdate profiles set role = 'viewer' where id = '${P.REC2.uid}';\n${as(P.AM)}\n`;
  assert.equal(run(P.AM, `${demote}update candidates set owner_id = '${P.REC2.uid}' where id = '${C.c03}';`).code, "23514");
  assert.ok(run(P.AM, `${demote}update candidates set availability = 'unavailable' where id = '${C.c02}';`).ok, "c02 stays owned by the demoted user and stays editable");
});
t("F2b: records ALREADY owned by an inactive account stay editable for everything except re-assignment rules (no retroactive break)", () => {
  assert.ok(run(P.AM, `update candidates set availability = 'unavailable' where id = '${C.c05}';`).ok);
  assert.ok(run(P.AM, `update candidates set owner_id = null where id = '${C.c05}';`).ok, "releasing it works");
  assert.ok(run(P.AM, `update candidates set owner_id = '${P.REC1.uid}' where id = '${C.c05}';`).ok, "re-homing it to an active recruiter works");
});
t("F3: a Recruiter cannot change a candidate's email (it decides which Website submissions attach to the record); administrators and the trusted pipeline can", () => {
  for (const id of [C.c01, C.c03]) {
    denied(run(P.REC1, `update candidates set email = 'other@test.invalid' where id = '${id}';`), `email of ${id}`);
  }
  denied(run(P.REC1, `update candidates set email = null where id = '${C.c01}';`), "blanking the email");
  assert.ok(run(P.REC1, `update candidates set availability = 'unavailable' where id = '${C.c01}';`).ok, "ordinary edits remain");
  assert.ok(run(P.REC1, `update candidates set email = email where id = '${C.c01}';`).ok, "writing the same value is not a change");
  assert.ok(run(P.AM, `update candidates set email = 'fixed.typo@test.invalid' where id = '${C.c01}';`).ok);
  assert.ok(run(P.service, `update candidates set email = 'fixed.typo2@test.invalid' where id = '${C.c01}';`).ok);
});
t("F3b: changing the email does not re-point document access (a Recruiter-owned candidate stays exactly as scoped)", () => {
  assert.equal(docs(P.REC1), "d00,d01");
});
t("F4: a Recruiter cannot re-point an application at another candidate; administrators can, but only while no linked CV would end up with an unrelated candidate", () => {
  const linked = run(P.REC2, `update applications set candidate_id = '${C.c01}' where id = '${A.a02}';`);
  assert.ok(!linked.ok && ["42501", "23514"].includes(linked.code), `refused either way: ${linked.code} ${linked.message}`);
  denied(run(P.REC1, `update applications set candidate_id = '${C.c02}' where id = '${A.a05}';`), "re-point own application");
  assert.ok(run(P.REC2, `update applications set status = 'reviewing' where id = '${A.a02}';`).ok, "ordinary edits remain");
  assert.ok(run(P.AM, `update applications set candidate_id = '${C.c01}' where id = '${A.a05}';`).ok, "no link: an administrator may re-point");
});
t("F4b: with a linked CV, re-pointing is refused for EVERY role including administrators and the service role; links are never deleted or replaced", () => {
  // a02 -> d02 (candidate c02); a04 -> d04 (c02); a01 -> d01 (c01); a06 -> d03 (c03)
  for (const who of ["AM", "SA", "service"]) {
    for (const [app, target] of [[A.a02, C.c01], [A.a04, C.c03], [A.a01, C.c02], [A.a06, C.c05]]) {
      const r = run(P[who], `update applications set candidate_id = '${target}' where id = '${app}';`);
      assert.equal(r.code, "23514", `${who} ${app.slice(-3)}: ${r.code} ${r.message}`);
      assert.match(r.message, /application_has_linked_documents/);
    }
  }
  assert.equal(list(must(run(P.service, "select count(*) from application_documents;"))), "5", "every historical link is still there");
  assert.equal(list(must(run(P.service, `select count(*) from application_documents ad join applications a on a.id = ad.application_id join candidate_documents d on d.id = ad.candidate_document_id where a.candidate_id <> d.candidate_id;`))), "0", "no link ever points at an unrelated candidate");
  assert.ok(run(P.service, `update applications set candidate_id = candidate_id, status = 'reviewing' where id = '${A.a02}';`).ok, "writing the same candidate_id is not a change");
});
t("F5: a Recruiter may claim an unassigned application only when its candidate is unassigned or already theirs", () => {
  // a04: candidate c02 is assigned to Rec2 -> Rec1 may not take the application (and so not its exact CV).
  denied(run(P.REC1, claim("applications", A.a04, P.REC1)), "claim on another recruiter's candidate");
  assert.equal(docs(P.REC1), "d00,d01", "a failed claim unlocks nothing");
  // Rec2 owns c02, so Rec2 may claim a04.
  assert.equal(docs(P.REC2, `${claim("applications", A.a04, P.REC2)}`), "d00,d02,d04");
  // unassigned application on an UNASSIGNED candidate: any recruiter may claim.
  const ok = must(run(P.service, `${as(P.service)}\ninsert into jobs (id, title, employer_id, status, publish_on_website) values ('${ID("000000000b11")}','Synthetic Role', '${ID("0000000000e1")}','open',true);
insert into applications (id, candidate_id, job_id, owner_id, status) values ('${ID("000000000a91")}', '${C.c03}', '${ID("000000000b11")}', null, 'new');
${as(P.REC1)}
${updated(claim("applications", ID("000000000a91"), P.REC1))}`));
  assert.equal(list(ok), "1");
});
t("F5b: administrators can still assign any application to any active recruiter (no managerial approval is needed for ordinary claims; none is bypassed for admins)", () => {
  assert.ok(run(P.AM, claim("applications", A.a04, P.REC1)).ok);
  assert.equal(docs(P.REC1, `${as(P.AM)}\n${claim("applications", A.a04, P.REC1)}\n${as(P.REC1)}`), "d00,d01,d04");
});
t("F5c: when an administrator assigns an application to a Recruiter, that Recruiter receives the EXACT linked CV and not the candidate's document history", () => {
  // a04 -> d04 on c02 (assigned to Rec2); the older d02 of the same candidate must stay closed to Rec1.
  assert.equal(docs(P.REC1, `${as(P.AM)}\n${claim("applications", A.a04, P.REC1)}\n${as(P.REC1)}`), "d00,d01,d04");
  // a06 -> d03 on the unassigned c03; the older d08 must stay closed.
  assert.equal(docs(P.REC1, `${as(P.AM)}\n${claim("applications", A.a06, P.REC1)}\n${as(P.REC1)}`), "d00,d01,d03");
  assert.equal(objects(P.REC1, `${as(P.AM)}\n${claim("applications", A.a06, P.REC1)}\n${as(P.REC1)}`), "d00,d01,d03");
});
t("F6: a Recruiter cannot create an application for another recruiter's candidate, nor owned by someone else", () => {
  const ins = (cand, owner, job = "000000000b03") => `insert into applications (candidate_id, job_id, owner_id, status) values ('${cand}', '${ID(job)}', ${owner ? `'${owner}'` : "null"}, 'new');`;
  denied(run(P.REC1, ins(C.c02, P.REC1.uid)), "own application on someone else's candidate");
  denied(run(P.REC1, ins(C.c01, P.REC2.uid)), "application owned by someone else");
  assert.ok(run(P.REC1, ins(C.c01, P.REC1.uid)).ok, "own candidate, own application");
  assert.ok(run(P.REC1, ins(C.c03, null, "000000000b02")).ok, "unassigned candidate, unassigned application");
});
t("F7: releasing an assignment removes the access it granted (recruiter releases their own candidate / application)", () => {
  assert.equal(docs(P.REC1, `update candidates set owner_id = null where id = '${C.c01}';`), "d01", "candidate route closes; a01 still links d01");
  assert.equal(docs(P.REC1, `update candidates set owner_id = null where id = '${C.c01}';\nupdate applications set owner_id = null where id = '${A.a01}';`), "");
  assert.equal(objects(P.REC1, `update candidates set owner_id = null where id = '${C.c01}';\nupdate applications set owner_id = null where id = '${A.a01}';`), "");
});
t("F7b: archiving an assigned record removes the access it granted", () => {
  // Only the admin tier can archive (a Recruiter cannot see, so cannot update, an archived row).
  const arch = (extra = "") => `${as(P.AM)}\nupdate candidates set archived_at = now() where id = '${C.c01}';\n${extra}${as(P.REC1)}`;
  assert.equal(docs(P.REC1, arch()), "d01");
  assert.equal(docs(P.REC1, arch(`update applications set archived_at = now() where id = '${A.a01}';\n`)), "");
  denied(run(P.REC1, `update candidates set archived_at = now() where id = '${C.c01}';`), "a Recruiter cannot archive");
});
t("F8: spoofed identity on the write path is limited: forged owner on UPDATE or insert never reaches another recruiter's documents", () => {
  denied(run(P.REC1, claim("candidates", C.c03, P.REC2)));
  denied(run(P.REC1, claim("applications", A.a05, P.REC2)));
  assert.equal(list(must(run(P.REC1, updated(claim("candidates", C.c02, P.REC1))))), "0");
  assert.equal(docs(P.REC1), "d00,d01");
});
t("F9: the ownership/identity trigger functions are SECURITY DEFINER with an empty search_path and executable by no client role", () => {
  const rows = must(run(P.service, `
select p.proname || '|' || p.prosecdef || '|' || coalesce(array_to_string(p.proconfig, ','), '') || '|' ||
       has_function_privilege('anon', p.oid, 'EXECUTE') || '|' || has_function_privilege('authenticated', p.oid, 'EXECUTE') || '|' ||
       exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0)
from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'guard\\_%\\_ownership\\_identity' order by 1;`)).rows;
  assert.deepEqual(rows.map((r) => r.split("|")[0]), ["guard_application_ownership_identity", "guard_candidate_ownership_identity"]);
  for (const row of rows) assert.match(row, /\|true\|search_path=""\|false\|false\|false$/, row);
  for (const fn of ["guard_candidate_ownership_identity()", "guard_application_ownership_identity()"]) {
    const r = run(P.SA, `select ${fn};`);
    assert.ok(!r.ok && ["42501", "0A000"].includes(r.code), `${fn}: ${r.code} ${r.message}`);
  }
});

// ------------------------------------------------------------------------------------------
// E. The effective normalized email used by the public matching function cannot be changed on its own
// ------------------------------------------------------------------------------------------
t("E1: email_normalized is a GENERATED ALWAYS column derived only from email, with the same normalization the intake function uses", () => {
  const r = must(run(P.service, `
select attgenerated::text || '|' || pg_get_expr(d.adbin, d.adrelid) from pg_attribute a join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  where a.attrelid = 'public.candidates'::regclass and a.attname = 'email_normalized';
select position('lower(nullif(btrim(p_email)' in pg_get_functiondef('public.submit_public_application(text,text,text,text,text,text,text)'::regprocedure)) > 0
   and position('c.email_normalized = v_email_normalized' in pg_get_functiondef('public.submit_public_application(text,text,text,text,text,text,text)'::regprocedure)) > 0;`));
  assert.equal(r.rows[0], "s|lower(TRIM(BOTH FROM email))");
  assert.equal(r.rows[1], "t");
});
t("E2: nobody, administrators and the service role included, can write email_normalized directly (insert or update)", () => {
  for (const who of ["REC1", "AM", "SA", "service"]) {
    const u = run(P[who], `update candidates set email_normalized = 'x@test.invalid' where id = '${C.c01}';`);
    assert.ok(!u.ok && ["428C9", "42501"].includes(u.code), `${who} update: ${u.code} ${u.message}`);
    const i = run(P[who], `insert into candidates (full_name, email, email_normalized) values ('Synthetic', 'e2.${who}@test.invalid', 'forged@test.invalid');`);
    assert.ok(!i.ok && ["428C9", "42501"].includes(i.code), `${who} insert: ${i.code} ${i.message}`);
  }
});
t("E3: any change that alters the effective email is a change of email: case, whitespace, blanking and setting from null are all refused for a Recruiter", () => {
  for (const value of ["'CAND.ONE@test.invalid'", "' cand.one@test.invalid '", "'cand.one+tag@test.invalid'", "null", "''"]) {
    const r = run(P.REC1, `update candidates set email = ${value} where id = '${C.c01}';`);
    assert.equal(r.code, "42501", `${value}: ${r.code} ${r.message}`);
    assert.match(r.message, /candidate_identity_protected/);
  }
  const nullEmail = `${as(P.service)}\nupdate candidates set email = null where id = '${C.c03}';\n${as(P.REC1)}\n`;
  assert.equal(run(P.REC1, `${nullEmail}update candidates set email = 'now.set@test.invalid' where id = '${C.c03}';`).code, "42501", "setting an email on an unassigned candidate that had none");
});
t("E4: the INSERT ... ON CONFLICT DO UPDATE route cannot be used to change an existing candidate's email", () => {
  const r = run(P.REC1, `insert into candidates (full_name, email) values ('Synthetic', 'cand.one@test.invalid') on conflict (email_normalized) where email_normalized is not null do update set email = 'redirected@test.invalid';`);
  assert.ok(!r.ok, "must not succeed");
  assert.equal(r.code, "42501", `${r.code} ${r.message}`);
  assert.equal(list(must(run(P.service, `select email from candidates where id = '${C.c01}';`))), "cand.one@test.invalid");
});
t("E5: after an administrator changes the email, the public matching follows the NEW address and the old one no longer matches", () => {
  const r = must(run(P.AM, `update candidates set email = 'moved.one@test.invalid' where id = '${C.c01}';\n${PIPELINE("moved.one@test.invalid", "Moved One")}
select 'matched=' || (:'cand' = '${C.c01}');
select count(*) from candidates where email_normalized = 'cand.one@test.invalid';`));
  assert.equal(r.rows[r.rows.length - 2], "matched=true");
  assert.equal(list(r), "0");
});

// ------------------------------------------------------------------------------------------
// C. Concurrency (real, separate sessions; committed throwaway rows removed afterwards)
// ------------------------------------------------------------------------------------------
const C90 = ID("000000000c90"), D90 = ID("000000000d90"), A90 = ID("000000000a90");
const CLEAN = `delete from storage.objects where name like 'candidates/${C90}/%'; delete from applications where id = '${A90}'; delete from candidates where id = '${C90}';`;
const SETUP = `${CLEAN}
insert into candidates (id, full_name, email, owner_id) values ('${C90}', 'Synthetic Concurrent', 'conc90@test.invalid', null);
insert into candidate_documents (id, candidate_id, document_type_id, original_filename, mime_type, size_bytes, object_path, is_current)
  select '${D90}', '${C90}', id, 'conc.pdf', 'application/pdf', 1, 'candidates/${C90}/${D90}', true from document_types where name = 'CV';
insert into storage.objects (bucket_id, name) values ('candidate-documents', 'candidates/${C90}/${D90}');
insert into applications (id, candidate_id, job_id, owner_id, status) values ('${A90}', '${C90}', '${ID("000000000b01")}', null, 'new');
insert into application_documents (application_id, candidate_document_id) values ('${A90}', '${D90}');`;
const seesTx = (who, tail) => `${as(who)}\nselect 'SEES=' || count(*) from candidate_documents where id = '${D90}';\nselect 'OBJ=' || count(*) from storage.objects where name = 'candidates/${C90}/${D90}';\n${tail}`;
const ownerNow = (table) => list(must(adminScript(`select coalesce(owner_id::text, 'none') from ${table} where id = '${table === "candidates" ? C90 : A90}';`)));

for (const [label, table] of [["candidate", "candidates"], ["application", "applications"]]) {
  t(`C: two Recruiters claim the same unassigned ${label} at once: exactly one wins, the loser updates nothing and gains no document`, async () => {
    must(adminScript(SETUP));
    try {
      const id = table === "candidates" ? C90 : A90;
      const s1 = runAsync(`begin;\n${as(P.REC1)}\nwith u as (update ${table} set owner_id = '${P.REC1.uid}' where id = '${id}' returning 1) select 'S1_UPDATED=' || count(*) from u;\nselect pg_sleep(1.5);\ncommit;`);
      await sleep(400);
      // A third session, Rec1 again, while Rec1's claim is NOT yet committed: no access yet.
      const s3 = runAsync(`begin;\n${seesTx(P.REC1, "commit;")}`);
      const s2 = runAsync(`begin;\n${as(P.REC2)}\nwith u as (update ${table} set owner_id = '${P.REC2.uid}' where id = '${id}' returning 1) select 'S2_UPDATED=' || count(*) from u;\n${seesTx(P.REC2, "commit;")}`);
      const [r1, r2, r3] = await Promise.all([s1, s2, s3]);
      assert.ok(r1.ok && r2.ok && r3.ok, [r1.stderr, r2.stderr, r3.stderr].join("|"));
      assert.ok(r1.rows.includes("S1_UPDATED=1"), r1.rows.join());
      assert.ok(r2.rows.includes("S2_UPDATED=0"), `the loser must not silently take the record: ${r2.rows.join()}`);
      assert.ok(r2.rows.includes("SEES=0") && r2.rows.includes("OBJ=0"), "the loser gains no document or file");
      assert.ok(r3.rows.includes("SEES=0") && r3.rows.includes("OBJ=0"), "an uncommitted claim grants nothing to another session of the same user");
      assert.equal(ownerNow(table), P.REC1.uid);
      // After commit the winner has access, the loser still does not.
      assert.equal(list(must(run(P.REC1, "select count(*) from candidate_documents where id = '" + D90 + "';"))), "1");
      assert.equal(list(must(run(P.REC2, "select count(*) from candidate_documents where id = '" + D90 + "';"))), "0");
      assert.equal(list(must(run(P.REC1, "select count(*) from storage.objects where name = 'candidates/" + C90 + "/" + D90 + "';"))), "1");
    } finally {
      adminScript(CLEAN);
    }
  });
}
t("C: a claim that is rolled back, or fails, unlocks nothing (the access follows the COMMITTED owner only)", async () => {
  must(adminScript(SETUP));
  try {
    const r = await runAsync(`begin;\n${as(P.REC1)}\nupdate candidates set owner_id = '${P.REC1.uid}' where id = '${C90}';\nselect 'INSIDE=' || count(*) from candidate_documents where id = '${D90}';\nrollback;`);
    assert.ok(r.ok, r.stderr);
    assert.ok(r.rows.includes("INSIDE=1"), "inside its own transaction the claimant sees the effect");
    assert.equal(ownerNow("candidates"), "none", "nothing was persisted");
    assert.equal(list(must(run(P.REC1, `select count(*) from candidate_documents where id = '${D90}';`))), "0");
    // a claim denied by the eligibility rule (candidate owned by someone else) unlocks nothing either
    must(adminScript(`update candidates set owner_id = '${P.REC2.uid}' where id = '${C90}';`));
    denied(run(P.REC1, claim("applications", A90, P.REC1)), "claim on another recruiter's candidate");
    assert.equal(list(must(run(P.REC1, `select count(*) from candidate_documents where id = '${D90}';`))), "0");
  } finally {
    adminScript(CLEAN);
  }
});
t("C: an administrator's reassignment racing a Recruiter's claim wins cleanly and removes the claimant's access", async () => {
  must(adminScript(SETUP));
  try {
    const s1 = runAsync(`begin;\n${as(P.REC1)}\nupdate candidates set owner_id = '${P.REC1.uid}' where id = '${C90}';\nselect pg_sleep(1.2);\ncommit;`);
    await sleep(300);
    const s2 = runAsync(`begin;\n${as(P.AM)}\nwith u as (update candidates set owner_id = '${P.REC2.uid}' where id = '${C90}' returning 1) select 'ADMIN_UPDATED=' || count(*) from u;\ncommit;`);
    const [r1, r2] = await Promise.all([s1, s2]);
    assert.ok(r1.ok && r2.ok, r1.stderr + r2.stderr);
    assert.ok(r2.rows.includes("ADMIN_UPDATED=1"));
    assert.equal(ownerNow("candidates"), P.REC2.uid);
    assert.equal(list(must(run(P.REC1, `select count(*) from candidate_documents where id = '${D90}';`))), "0");
    assert.equal(list(must(run(P.REC2, `select count(*) from candidate_documents where id = '${D90}';`))), "1");
  } finally {
    adminScript(CLEAN);
  }
});
t("C: the throwaway rows were removed (the fixtures are exactly as built)", () => {
  assert.equal(list(must(adminScript(`select (select count(*) from candidates where id = '${C90}') + (select count(*) from storage.objects where name like 'candidates/${C90}/%');`))), "0");
  assert.ok(DB);
});

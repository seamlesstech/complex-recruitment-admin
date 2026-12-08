// Phase 5D: the database contract the role-aware Admin interface relies on. Each statement here is the
// one the application sends (lib/ownership/actions.ts, lib/settings/actions.ts), run as the real roles on
// the LOCAL throwaway PostgreSQL with the Phase 5C schema (see tests/db/_harness.mjs). No migration is
// involved: Phase 5D adds no database change, so these prove the existing rules support the interface.
//
//   DB_TEST=1 node --test tests/db/ui-contract.test.mjs          (cx_5c, the default for this suite)

import assert from "node:assert/strict";
import { t, ID, P, C, A, as, run, adminScript, runAsync, sleep, must, denied, list } from "./_harness.mjs";

const n = (p, sql) => Number(list(must(run(p, sql))));
const J = Object.fromEntries(["b02", "b03", "b04", "b05"].map((k) => [k, ID(`000000000${k}`)]));
const EQ = { e01: ID("000000000e01") };
const SR = { f01: ID("000000000f01") };

// The exact compare-and-set statements of claimRecordAction / releaseRecordAction (PostgREST turns
// `.update().eq().is().is().select("id")` into this UPDATE ... RETURNING under the caller's session).
const CLAIM = (table, id, p) =>
  `with u as (update ${table} set owner_id = '${p.uid}' where id = '${id}' and owner_id is null and archived_at is null returning id) select count(*) from u;`;
const RELEASE = (table, id, p) =>
  `with u as (update ${table} set owner_id = null where id = '${id}' and owner_id = '${p.uid}' and archived_at is null returning id) select count(*) from u;`;
const OWNER = (table, id) => `select coalesce(owner_id::text, 'null') from ${table} where id = '${id}' and archived_at is null;`;
const UNASSIGNED = [
  ["jobs", J.b04],
  ["candidates", C.c03],
  ["applications", A.a06],
  ["staff_requests", SR.f01],
  ["enquiries", EQ.e01],
];

// ------------------------------------------------------------------------------------------
// 1. Assign to me / Release in all five modules
// ------------------------------------------------------------------------------------------
for (const [table, id] of UNASSIGNED) {
  t(`CLAIM ${table}: a Recruiter's compare-and-set claim matches exactly one row and the owner reads back as them`, () => {
    const r = must(run(P.REC1, `${CLAIM(table, id, P.REC1)}\n${OWNER(table, id)}`));
    assert.deepEqual(r.rows, ["1", P.REC1.uid]);
  });

  t(`CLAIM ${table}: a second claim (another Recruiter, or a repeat click) matches nothing and never overwrites`, () => {
    const r = must(run(P.REC1, `${CLAIM(table, id, P.REC1)}
${as(P.REC2)}
${CLAIM(table, id, P.REC2)}
${OWNER(table, id)}
${as(P.REC1)}
${CLAIM(table, id, P.REC1)}
${OWNER(table, id)}`));
    // REC2 matched 0 and can still read who owns it (the app then says "assigned to someone else");
    // REC1's repeat matched 0 and reads itself as owner (the app treats that as already done).
    assert.deepEqual(r.rows, ["1", "0", P.REC1.uid, "0", P.REC1.uid]);
  });

  t(`RELEASE ${table}: only the owner's release matches; another Recruiter's release matches nothing`, () => {
    const r = must(run(P.REC1, `${CLAIM(table, id, P.REC1)}
${as(P.REC2)}
${RELEASE(table, id, P.REC2)}
${as(P.REC1)}
${RELEASE(table, id, P.REC1)}
${OWNER(table, id)}`));
    assert.deepEqual(r.rows, ["1", "0", "1", "null"]);
  });

  t(`CLAIM ${table}: a Viewer, Invited or Disabled account's claim never changes the owner (refused or matches nothing)`, () => {
    // The claim action refuses non-operational roles before the database; this proves the database
    // would refuse them too: the UPDATE either raises a permission error or matches no row.
    for (const who of ["VIEW", "INV", "DIS"]) {
      const r = run(P[who], CLAIM(table, id, P[who]));
      assert.ok(r.code === "42501" || (r.ok && list(r) === "0"), `${who} ${table}: ${r.code ?? list(r)}`);
    }
    assert.equal(list(must(adminScript(OWNER(table, id)))), "null", "the owner is untouched");
  });
}

t("CLAIM: two concurrent sessions claiming the same record: exactly one wins, the other matches nothing", async () => {
  const id = C.c03;
  const reset = `update candidates set owner_id = null where id = '${id}';`;
  must(adminScript(reset));
  try {
    const tx = (p, wait) => `begin;\n${as(p)}\n${CLAIM("candidates", id, p)}\n${wait ? "select pg_sleep(1.2);\n" : ""}commit;`;
    const s1 = runAsync(tx(P.REC1, true));
    await sleep(300);
    const s2 = runAsync(tx(P.REC2, false));
    const [r1, r2] = await Promise.all([s1, s2]);
    assert.ok(r1.ok && r2.ok, `${r1.stderr}|${r2.stderr}`);
    // The second UPDATE waits for the first to commit, re-checks `owner_id is null` and matches nothing.
    assert.deepEqual([r1.rows.at(-1), r2.rows.at(-1)], ["1", "0"]);
    assert.equal(list(must(adminScript(OWNER("candidates", id)))), P.REC1.uid);
  } finally {
    must(adminScript(reset));
  }
  assert.equal(list(must(adminScript(OWNER("candidates", id)))), "null");
});

t("RELEASE: a published, open vacancy cannot be released (the interface hides Release and explains why)", () => {
  const r = run(P.REC1, `${CLAIM("jobs", J.b04, P.REC1)}
update jobs set status = 'open', publish_on_website = true where id = '${J.b04}';
${RELEASE("jobs", J.b04, P.REC1)}`);
  assert.equal(r.code, "42501");
  assert.match(r.message, /job_publish_requires_owner/);
});

t("CLAIM: an unassigned application whose candidate belongs to another Recruiter cannot be claimed (shown as claim-blocked)", () => {
  const r = run(P.REC2, `${CLAIM("candidates", C.c03, P.REC2)}
${as(P.REC1)}
${CLAIM("applications", A.a06, P.REC1)}`);
  assert.equal(r.code, "42501");
  assert.match(r.message, /application_claim_ineligible/);
  // ...and is claimable while the candidate is unassigned or theirs.
  assert.equal(n(P.REC1, CLAIM("applications", A.a06, P.REC1)), 1);
  assert.equal(n(P.REC1, `${CLAIM("candidates", C.c03, P.REC1)}\n${CLAIM("applications", A.a06, P.REC1)}`), 1);
});

t("SAVE: a Recruiter's Save that keeps the owner (no owner_id in the update) never undoes a claim", () => {
  // The app omits owner_id for non-administrators; the owner stays whatever the database holds.
  const r = must(run(P.REC1, `${CLAIM("candidates", C.c03, P.REC1)}
update candidates set availability = 'working' where id = '${C.c03}';
${OWNER("candidates", C.c03)}`));
  assert.deepEqual(r.rows, ["1", P.REC1.uid]);
});

t("WORK SUMMARY: the dashboard counts read with a Recruiter's session agree with the records they own", () => {
  const mine = n(P.REC1, `select count(*) from candidates where archived_at is null and owner_id = '${P.REC1.uid}';`);
  const after = n(P.REC1, `${CLAIM("candidates", C.c03, P.REC1)}
select count(*) from candidates where archived_at is null and owner_id = '${P.REC1.uid}';`);
  assert.equal(after, mine + 1);
  const unassigned = n(P.REC1, "select count(*) from candidates where archived_at is null and owner_id is null;");
  assert.ok(unassigned >= 1, "the unassigned queue is visible to a Recruiter");
});

t("WORK SUMMARY: 'All open' read with a Recruiter's session is the organisation-wide figure, as an administrator sees it", () => {
  // The panel's third column is the same head count without an owner filter. It is only labelled
  // organisation-wide because a Recruiter's RLS lets them read every non-archived record.
  const open = {
    jobs: "select count(*) from jobs where archived_at is null and status <> 'closed';",
    candidates: "select count(*) from candidates where archived_at is null;",
    applications: "select count(*) from applications where archived_at is null and status not in ('placed','rejected','withdrawn');",
    staff_requests: "select count(*) from staff_requests where archived_at is null and status not in ('filled','closed');",
    enquiries: "select count(*) from enquiries where archived_at is null and status not in ('converted','closed');",
  };
  for (const [table, sql] of Object.entries(open)) {
    const rec = n(P.REC1, sql);
    assert.equal(rec, n(P.SA, sql), `${table}: Recruiter and Super Admin agree`);
    assert.equal(rec, n(P.AM, sql), `${table}: Recruiter and Manager agree`);
    // ...and the Viewer cannot run it at all (they read only the safe views).
    const viewer = run(P.VIEW, sql);
    assert.ok(viewer.code === "42501" || list(viewer) === "0", `${table}: Viewer ${viewer.code ?? list(viewer)}`);
  }
});

// ------------------------------------------------------------------------------------------
// 2. My profile
// ------------------------------------------------------------------------------------------
const NAME = (p, name) =>
  `with u as (update profiles set display_name = '${name}' where id = '${p.uid}' returning display_name, initials) select display_name || '|' || initials from u;`;

for (const who of ["SA", "AM", "REC1", "VIEW"]) {
  t(`PROFILE ${who}: the display-name save updates exactly their own row and returns the derived initials`, () => {
    const r = must(run(P[who], NAME(P[who], "Synthetic Person")));
    assert.deepEqual(r.rows, ["Synthetic Person|SP"]);
  });
}

t("PROFILE: no one can rename someone else, or change their own email, role or status through the profile", () => {
  assert.equal(must(run(P.REC1, NAME(P.REC2, "Not Mine"))).rows.length, 0, "another member's row matches nothing");
  for (const set of ["email = 'x@test.invalid'", "role = 'super_admin'", "status = 'disabled'", "initials = 'ZZ'"]) {
    denied(run(P.REC1, `update profiles set ${set} where id = '${P.REC1.uid}';`), set);
  }
  for (const who of ["INV", "DIS"]) {
    assert.equal(must(run(P[who], NAME(P[who], "Synthetic Person"))).rows.length, 0, `${who} cannot edit their profile`);
  }
});

// ------------------------------------------------------------------------------------------
// 3. Notification preferences
// ------------------------------------------------------------------------------------------
const UPSERT = (p, key, inApp, email, owner = p.uid) => `with u as (
  insert into notification_preferences (profile_id, event_key, in_app, email)
  values ('${owner}', '${key}', ${inApp}, ${email})
  on conflict (profile_id, event_key) do update set in_app = excluded.in_app, email = excluded.email
  returning event_key) select count(*) from u;`;
const EFFECTIVE = (key) => `select in_app::text || '/' || email::text from effective_notification_preferences where event_key = '${key}';`;

for (const who of ["SA", "AM", "REC1", "VIEW"]) {
  t(`PREFERENCES ${who}: the save upserts their own row (insert, then update) and the effective view reflects it`, () => {
    const r = must(run(P[who], `${UPSERT(P[who], "assignment", false, true)}
${EFFECTIVE("assignment")}
${UPSERT(P[who], "assignment", true, false)}
${EFFECTIVE("assignment")}`));
    assert.deepEqual(r.rows, ["1", "false/true", "1", "true/false"]);
  });
}

t("PREFERENCES: another member's row, an unknown event and an inactive account are all refused", () => {
  denied(run(P.REC1, UPSERT(P.REC1, "assignment", true, true, P.REC2.uid)), "someone else's preferences");
  assert.equal(run(P.REC1, UPSERT(P.REC1, "not_an_event", true, true)).code, "23503", "unknown event key");
  for (const who of ["INV", "DIS"]) denied(run(P[who], UPSERT(P[who], "assignment", true, true)), who);
  denied(run(P.anon, "select count(*) from notification_preferences;"), "anon");
});

t("PREFERENCES: the event types the settings page lists are readable by active staff", () => {
  for (const who of ["SA", "REC1", "VIEW"]) {
    assert.equal(n(P[who], "select count(*) from notification_event_types;"), 6, who);
    assert.equal(n(P[who], "select count(*) from effective_notification_preferences;"), 6, who);
  }
});

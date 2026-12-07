// Phase 5C: staff profile security, the last-Super-Admin guard, the team directory, personal
// notifications and preferences, audit events and activity. Real SQL on the LOCAL throwaway PostgreSQL
// (see tests/db/_harness.mjs). Models privileges, RLS, triggers and functions; NOT GoTrue/PostgREST.
//
//   DB_TEST=1 DB_TEST_DB=cx_5c     node --test tests/db/staff-security.test.mjs   (Phase 5C applied; default)
//   DB_TEST=1 DB_TEST_DB=cx_5c_pre node --test tests/db/staff-security.test.mjs   (5B only: the new tests detect the change)

import assert from "node:assert/strict";
import { t, ID, P, as, run, adminScript, runAsync, sleep, must, denied, list } from "./_harness.mjs";

const n = (p, sql) => Number(list(must(run(p, sql))));
const rows = (p, sql) => must(run(p, sql)).rows;
/** Number of rows an UPDATE touched (RLS-filtered UPDATEs match zero rows without an error). */
const upd = (p, table, set, where) => n(p, `with u as (update ${table} set ${set} where ${where} returning 1) select count(*) from u;`);
const ME = (p) => `id = '${p.uid}'`;
const code = (r) => (r.ok ? "ok" : r.code);

// ------------------------------------------------------------------------------------------
// 1. Staff profile security
// ------------------------------------------------------------------------------------------
for (const who of ["REC1", "VIEW", "AM", "SA"]) {
  t(`PROFILE: ${who} may rename themselves; initials are derived, never typed`, () => {
    const r = must(run(P[who], `update profiles set display_name = '  Renamed Person  ' where ${ME(P[who])};
select display_name || '|' || initials from profiles where ${ME(P[who])};`));
    assert.equal(list(r), "Renamed Person|RP");
  });
}
t("PROFILE: a single-word name derives two initials; a blank-ish name is refused", () => {
  assert.equal(list(must(run(P.REC1, `update profiles set display_name = 'Cher' where ${ME(P.REC1)}; select initials from profiles where ${ME(P.REC1)};`))), "CH");
  assert.equal(run(P.REC1, `update profiles set display_name = '   ' where ${ME(P.REC1)};`).code, "23514");
});
t("PROFILE: presentation fields are validated (name length and characters, https-only avatar reference)", () => {
  assert.equal(run(P.REC1, `update profiles set display_name = '' where ${ME(P.REC1)};`).code, "23514");
  assert.equal(run(P.REC1, `update profiles set display_name = '${"x".repeat(81)}' where ${ME(P.REC1)};`).code, "23514");
  assert.equal(run(P.REC1, `update profiles set display_name = E'Bad\\nName' where ${ME(P.REC1)};`).code, "23514");
  assert.ok(run(P.REC1, `update profiles set display_name = '${"x".repeat(80)}' where ${ME(P.REC1)};`).ok);
  assert.ok(run(P.REC1, `update profiles set avatar_url = 'https://cdn.test.invalid/a.png' where ${ME(P.REC1)};`).ok);
  assert.ok(run(P.REC1, `update profiles set avatar_url = null where ${ME(P.REC1)};`).ok);
  for (const bad of ["http://cdn.test.invalid/a.png", "javascript:alert(1)", "data:image/png;base64,AAAA", "https://a b.invalid/x", `https://x.invalid/${"a".repeat(2050)}`]) {
    assert.equal(run(P.REC1, `update profiles set avatar_url = '${bad}' where ${ME(P.REC1)};`).code, "23514", bad.slice(0, 30));
  }
});
for (const col of ["email", "role", "status", "initials", "invited_at", "joined_at", "created_at", "id", "updated_at"]) {
  const val = { email: "'new@test.invalid'", role: "'super_admin'", status: "'active'", initials: "'ZZ'", invited_at: "now()", joined_at: "now()", created_at: "now()", id: `'${ID("0000000000ff")}'`, updated_at: "now()" }[col];
  t(`PROFILE: nobody changes their own ${col} (column privilege)`, () => {
    for (const who of ["REC1", "VIEW", "AM", "SA"]) denied(run(P[who], `update profiles set ${col} = ${val} where ${ME(P[who])};`), `${who} ${col}`);
  });
}
t("PROFILE: a Manager and a Super Admin cannot modify another staff member's profile (zero rows, no error that looks like success)", () => {
  for (const who of ["AM", "SA"]) {
    assert.equal(upd(P[who], "profiles", "display_name = 'Hijacked'", ME(P.REC1)), 0, who);
    assert.equal(upd(P[who], "profiles", "display_name = 'Hijacked'", "true"), 1, `${who} updates only their own row even with an unconditional WHERE`);
    denied(run(P[who], `update profiles set role = 'viewer' where ${ME(P.REC1)};`), `${who} role`);
    denied(run(P[who], `update profiles set status = 'disabled' where ${ME(P.REC1)};`), `${who} status`);
    denied(run(P[who], `update profiles set email = 'x@test.invalid' where ${ME(P.REC1)};`), `${who} email`);
  }
});
t("PROFILE: role escalation and status manipulation are refused for every role", () => {
  for (const who of ["REC1", "REC2", "VIEW", "AM"]) {
    denied(run(P[who], `update profiles set role = 'super_admin' where ${ME(P[who])};`), `${who} -> super_admin`);
    denied(run(P[who], `update profiles set role = 'admin_manager', status = 'active' where ${ME(P[who])};`), `${who} -> admin_manager`);
  }
  for (const who of ["DIS", "INV"]) {
    // A Disabled or Invited account cannot re-activate itself: it cannot even see or touch its own row.
    assert.equal(upd(P[who], "profiles", "display_name = 'Back'", ME(P[who])), 0, who);
    denied(run(P[who], `update profiles set status = 'active' where ${ME(P[who])};`), `${who} status`);
  }
  assert.equal(code(run(P.anon, `update profiles set display_name = 'x';`)), "42501");
});
t("PROFILE: even if a column grant ever regressed, a session still cannot change identity, email, role, status or dates (trigger defence in depth)", () => {
  for (const [who, col, val] of [["REC1", "role", "'super_admin'"], ["AM", "role", "'viewer'"], ["AM", "status", "'disabled'"], ["VIEW", "email", "'x@test.invalid'"], ["REC1", "joined_at", "now()"], ["REC1", "invited_at", "now()"], ["REC1", "created_at", "now()"]]) {
    const r = adminScript(`begin;
grant update (role, status, email, joined_at, invited_at, created_at) on public.profiles to authenticated;
${as(P[who])}
update profiles set ${col} = ${val} where ${ME(P[who])};
rollback;`);
    assert.equal(r.code, "42501", `${who} ${col}: ${r.code} ${r.message}`);
    assert.match(r.message, /profile_field_protected/);
  }
});
t("PROFILE: the SELECT policy limits profile reads to Active callers; administrators and Recruiters read colleagues' non-sensitive columns, a Viewer only their own row, nothing to Invited/Disabled/anon", () => {
  for (const who of ["SA", "AM", "REC1", "REC2"]) assert.equal(n(P[who], "select count(*) from profiles;"), 7, who);
  assert.equal(n(P.VIEW, "select count(*) from profiles;"), 1, "a Viewer reads only their own profile");
  assert.equal(n(P.VIEW, `select count(*) from profiles where id = '${P.VIEW.uid}';`), 1);
  assert.equal(n(P.VIEW, `select count(*) from profiles where id <> '${P.VIEW.uid}';`), 0, "no other staff member, by any filter");
  for (const who of ["INV", "DIS"]) assert.equal(n(P[who], "select count(*) from profiles;"), 0, who);
  denied(run(P.anon, "select count(*) from profiles;"));
});

// ---- trusted workflows keep working (invitation, onboarding) --------------------------------
t("COMPAT: invitation still works: GoTrue's insert creates the Invited profile (handle_new_user), the service role sets the role while Invited, then activates it", () => {
  const NEW = ID("0000000000b9");
  // auth.users is written by GoTrue (supabase_auth_admin), modelled here by the trusted harness superuser.
  const r = must(adminScript(`begin;
insert into auth.users (id, email, raw_user_meta_data) values ('${NEW}', 'new.invitee@test.invalid', '{"display_name":"New Invitee"}');
select role || '/' || status || '/' || initials || '/' || email from profiles where id = '${NEW}';
${as(P.service)}
with u as (update profiles set role = 'recruiter' where id = '${NEW}' and status = 'invited' returning 1) select 'ROLE_SET=' || count(*) from u;
with u as (update profiles set status = 'active', joined_at = now() where id = '${NEW}' and status = 'invited' returning 1) select 'ACTIVATED=' || count(*) from u;
select role || '/' || status from profiles where id = '${NEW}';
rollback;`));
  assert.deepEqual(r.rows.filter((x) => x !== "begin" ).slice(-4), ["viewer/invited/NI/new.invitee@test.invalid", "ROLE_SET=1", "ACTIVATED=1", "recruiter/active"]);
});
t("COMPAT: the existing invited and disabled fixture accounts are unchanged and the service role may still re-role an Invited profile", () => {
  assert.equal(upd(P.service, "profiles", "role = 'viewer'", `id = '${P.INV.uid}' and status = 'invited'`), 1);
  assert.equal(upd(P.service, "profiles", "status = 'active', joined_at = now()", `id = '${P.INV.uid}' and status = 'invited'`), 1);
});

// ---- last Super Admin ------------------------------------------------------------------------
t("LAST SUPER ADMIN: the only active Super Admin cannot be demoted, disabled, invited-back or deleted by any path", () => {
  assert.equal(n(P.service, "select count(*) from profiles where role = 'super_admin' and status = 'active';"), 1, "fixture has exactly one");
  for (const sql of [
    `update profiles set role = 'admin_manager' where ${ME(P.SA)};`,
    `update profiles set status = 'disabled' where ${ME(P.SA)};`,
    `update profiles set status = 'invited' where ${ME(P.SA)};`,
    `update profiles set role = 'viewer', status = 'disabled' where ${ME(P.SA)};`,
    `delete from profiles where ${ME(P.SA)};`,
    `update profiles set role = 'recruiter' where role = 'super_admin';`,
  ]) {
    const r = run(P.service, sql);
    assert.equal(r.code, "23514", `${sql}: ${r.code} ${r.message}`);
    assert.match(r.message, /last_super_admin_protected/);
  }
  // A cascade from Auth (deleting the Auth user deletes the profile) is refused as well. GoTrue is modelled by the superuser.
  const cascade = adminScript(`begin;\ndelete from auth.users where ${ME(P.SA)};\nrollback;`);
  assert.equal(cascade.code, "23514");
  assert.equal(n(P.service, "select count(*) from profiles where role = 'super_admin' and status = 'active';"), 1);
});
t("LAST SUPER ADMIN: a second active Super Admin makes the demotion legitimate, and only one of them can be removed", () => {
  const r = must(run(P.service, `update profiles set role = 'super_admin' where ${ME(P.AM)};
update profiles set role = 'admin_manager' where ${ME(P.SA)};
select count(*) from profiles where role = 'super_admin' and status = 'active';`));
  assert.equal(list(r), "1");
  const second = run(P.service, `update profiles set role = 'super_admin' where ${ME(P.AM)};
update profiles set role = 'admin_manager' where ${ME(P.SA)};
update profiles set status = 'disabled' where ${ME(P.AM)};`);
  assert.equal(second.code, "23514");
});
t("LAST SUPER ADMIN: non-Super-Admin changes and unrelated updates are never blocked", () => {
  assert.equal(upd(P.service, "profiles", "role = 'viewer'", ME(P.REC1)), 1);
  assert.equal(upd(P.service, "profiles", "status = 'disabled'", ME(P.REC2)), 1);
  assert.equal(upd(P.service, "profiles", "display_name = 'Test Super Admin Renamed'", ME(P.SA)), 1);
  assert.equal(upd(P.SA, "profiles", "display_name = 'Test Super Admin Renamed'", ME(P.SA)), 1);
});
// Real concurrent sessions (separate psql connections): the second Super Admin is created in a committed
// setup step and restored afterwards. Every pair of operations that would together leave no Active Super
// Admin must have exactly one success and one refusal, whatever the interleaving.
const SA_COUNT = "select count(*) from profiles where role = 'super_admin' and status = 'active';";
const SECOND_SA = `update profiles set role = 'super_admin' where id = '${P.AM.uid}';`;
const RESTORE_SA = `update profiles set role = 'super_admin', status = 'active' where id = '${P.SA.uid}';
update profiles set role = 'admin_manager', status = 'active' where id = '${P.AM.uid}';`;
for (const [label, first, second, asWho] of [
  ["demote both", `update profiles set role = 'viewer' where id = '${P.SA.uid}';`, `update profiles set role = 'admin_manager' where id = '${P.AM.uid}';`, "service"],
  ["disable both", `update profiles set status = 'disabled' where id = '${P.SA.uid}';`, `update profiles set status = 'disabled' where id = '${P.AM.uid}';`, "service"],
  ["demote one while disabling the other", `update profiles set role = 'recruiter' where id = '${P.SA.uid}';`, `update profiles set status = 'disabled' where id = '${P.AM.uid}';`, "service"],
  ["disable one while demoting the other (reverse order)", `update profiles set status = 'disabled' where id = '${P.AM.uid}';`, `update profiles set role = 'recruiter' where id = '${P.SA.uid}';`, "service"],
]) {
  t(`LAST SUPER ADMIN: concurrent sessions: ${label}: exactly one succeeds and one Active Super Admin remains`, async () => {
    must(adminScript(SECOND_SA));
    try {
      // Each operation runs as the service role (the trusted server path that administers accounts).
      const tx = (sql, wait) => `begin;\n${as(P[asWho])}\n${sql}\n${wait ? "select pg_sleep(1.2);\n" : ""}commit;`;
      const s1 = runAsync(tx(first, true));
      await sleep(300);
      const s2 = runAsync(tx(second, false));
      const [r1, r2] = await Promise.all([s1, s2]);
      const outcomes = [r1, r2].map((r) => (r.ok ? "ok" : r.code));
      assert.deepEqual(outcomes.sort(), ["23514", "ok"], `${label}: ${r1.stderr}|${r2.stderr}`);
      assert.match([r1, r2].find((r) => !r.ok).stderr, /last_super_admin_protected/);
      assert.equal(list(must(adminScript(SA_COUNT))), "1", "exactly one Active Super Admin remains");
    } finally {
      must(adminScript(RESTORE_SA));
    }
    assert.equal(list(must(adminScript(`select role || '/' || status from profiles where id = '${P.SA.uid}';`))), "super_admin/active");
    assert.equal(list(must(adminScript(`select role || '/' || status from profiles where id = '${P.AM.uid}';`))), "admin_manager/active");
  });
}
t("LAST SUPER ADMIN: concurrent sessions: two committed deletions of the two Super Admins' Auth users cannot both succeed", async () => {
  // Uses two throwaway Super Admins so the fixture accounts are never deleted; the fixture SA is demoted for the duration.
  const X = ID("0000000000c8"), Y = ID("0000000000c9");
  must(adminScript(`insert into auth.users (id, email, raw_user_meta_data) values
  ('${X}', 'sa.x@test.invalid', '{"display_name":"Throwaway SA X"}'), ('${Y}', 'sa.y@test.invalid', '{"display_name":"Throwaway SA Y"}');
update profiles set role = 'super_admin', status = 'active', joined_at = now() where id in ('${X}', '${Y}');
update profiles set role = 'admin_manager' where id = '${P.SA.uid}';`));
  try {
    const s1 = runAsync(`begin;\ndelete from auth.users where id = '${X}';\nselect pg_sleep(1.2);\ncommit;`);
    await sleep(300);
    const s2 = runAsync(`begin;\ndelete from auth.users where id = '${Y}';\ncommit;`);
    const [r1, r2] = await Promise.all([s1, s2]);
    assert.deepEqual([r1, r2].map((r) => (r.ok ? "ok" : r.code)).sort(), ["23514", "ok"], `${r1.stderr}|${r2.stderr}`);
    assert.equal(list(must(adminScript(SA_COUNT))), "1");
  } finally {
    must(adminScript(`update profiles set role = 'super_admin' where id = '${P.SA.uid}';
delete from auth.users where id in ('${X}', '${Y}');`));
  }
  assert.equal(list(must(adminScript(SA_COUNT))), "1");
  assert.equal(list(must(adminScript(`select count(*) from auth.users where id in ('${X}', '${Y}');`))), "0");
});
t("LAST SUPER ADMIN: legitimate administration is not obstructed: with two Super Admins either may be demoted; promotion, re-activation and every non-Super-Admin change pass", () => {
  const r = must(run(P.service, `update profiles set role = 'super_admin' where id = '${P.AM.uid}';
update profiles set role = 'admin_manager' where id = '${P.AM.uid}';
update profiles set role = 'super_admin' where id = '${P.REC1.uid}';
update profiles set status = 'disabled' where id = '${P.SA.uid}';
update profiles set status = 'active' where id = '${P.SA.uid}';
update profiles set role = 'recruiter' where id = '${P.REC1.uid}';
update profiles set role = 'viewer', status = 'disabled' where id = '${P.REC2.uid}';
update profiles set status = 'active', joined_at = now() where id = '${P.INV.uid}' and status = 'invited';
select count(*) from profiles where role = 'super_admin' and status = 'active';`));
  assert.equal(list(r), "1");
});

// ------------------------------------------------------------------------------------------
// 2. Staff emails: no SELECT; the directory is role-aware
// ------------------------------------------------------------------------------------------
t("EMAIL: no client can read profiles.email, select it, or filter on it", () => {
  for (const who of ["SA", "AM", "REC1", "VIEW"]) {
    denied(run(P[who], "select email from profiles;"), `${who} select`);
    denied(run(P[who], "select count(*) from profiles where email like '%test.invalid';"), `${who} filter`);
    denied(run(P[who], "select * from profiles;"), `${who} select *`);
    denied(run(P[who], "select p.* from profiles p;"), `${who} p.*`);
    assert.equal(n(P[who], "select count(*) from profiles where role is not null;"), who === "VIEW" ? 1 : 7);
    assert.ok(run(P[who], "select id, display_name, initials, avatar_url, role, status, invited_at, joined_at from profiles;").ok);
  }
});
t("EMAIL: team_directory gives emails to administrators and Recruiters and, to everybody else, only their own", () => {
  const dir = (who) => rows(P[who], "select display_name || '|' || coalesce(email, '-') || '|' || status from team_directory() order by display_name;");
  for (const who of ["SA", "AM"]) {
    const r = dir(who);
    assert.equal(r.length, 7, `${who} sees every member, including Invited and Disabled`);
    assert.ok(r.every((x) => !x.split("|")[1].startsWith("-")), `${who} sees every email`);
  }
  const rec = dir("REC1");
  assert.equal(rec.length, 5, "a Recruiter sees Active members only");
  assert.ok(rec.every((x) => x.split("|")[1].includes("@")), "Recruiters keep seeing colleagues' emails (unchanged behaviour)");
  const view = dir("VIEW");
  assert.deepEqual(view, ["Test Viewer|viewer@test.invalid|active"], "a Viewer receives only their own row (no colleague names, roles or emails)");
  for (const who of ["INV", "DIS"]) assert.equal(n(P[who], "select count(*) from team_directory();"), 0, who);
  denied(run(P.anon, "select count(*) from team_directory();"));
});
t("TEAM: team_summary gives every Active role only Active-member counts per role (no names, ids or emails); nothing to Invited, Disabled or anon", () => {
  for (const who of ["SA", "AM", "REC1", "VIEW"]) {
    assert.equal(list(must(run(P[who], "select string_agg(role || '=' || active_members, ',' order by role) from team_summary();"))),
      "super_admin=1,admin_manager=1,recruiter=2,viewer=1", who);
  }
  assert.equal(list(must(run(P.SA, "select array_to_string(proargnames, ',') from pg_proc where proname = 'team_summary';"))), "role,active_members");
  for (const who of ["INV", "DIS"]) assert.equal(n(P[who], "select count(*) from team_summary();"), 0, who);
  denied(run(P.anon, "select count(*) from team_summary();"));
});
t("EMAIL: the directory returns exactly its documented columns and is not executable by PUBLIC or anon", () => {
  assert.equal(list(must(run(P.SA, "select array_to_string(proargnames, ',') from pg_proc where proname = 'team_directory';"))),
    "id,display_name,email,initials,avatar_url,role,status,invited_at,joined_at");
  assert.equal(list(must(run(P.SA, "select has_function_privilege('anon', 'public.team_directory()', 'EXECUTE')::text;"))), "false");
  assert.equal(list(must(run(P.SA, "select has_function_privilege('public', 'public.team_directory()', 'EXECUTE')::text;"))), "false");
});

// ------------------------------------------------------------------------------------------
// 3. Personal notifications and preferences
// ------------------------------------------------------------------------------------------
t("NOTIFICATIONS: a user reads only their own notifications, and only while Active", () => {
  assert.equal(n(P.REC1, "select count(*) from notifications;"), 1);
  assert.equal(n(P.VIEW, "select count(*) from notifications;"), 1);
  assert.equal(n(P.REC2, "select count(*) from notifications;"), 0);
  assert.equal(n(P.AM, "select count(*) from notifications;"), 0, "administrators do not read other people's notifications");
  assert.equal(n(P.SA, "select count(*) from notifications;"), 0);
  assert.equal(n(P.DIS, "select count(*) from notifications;"), 0, "a Disabled account has a notification row, but cannot read it");
  assert.equal(n(P.INV, "select count(*) from notifications;"), 0);
  denied(run(P.anon, "select count(*) from notifications;"));
});
t("NOTIFICATIONS: updates stay column-limited (read_at only), own-row only and Active-only", () => {
  assert.equal(upd(P.REC1, "notifications", "read_at = now()", `recipient_id = '${P.REC1.uid}'`), 1);
  assert.equal(upd(P.REC1, "notifications", "read_at = now()", `recipient_id = '${P.VIEW.uid}'`), 0);
  assert.equal(upd(P.DIS, "notifications", "read_at = now()", `recipient_id = '${P.DIS.uid}'`), 0);
  for (const col of ["title = 'x'", "message = 'x'", "recipient_id = '" + P.REC2.uid + "'", "type = 'new_enquiry'", "created_at = now()"]) {
    denied(run(P.REC1, `update notifications set ${col} where recipient_id = '${P.REC1.uid}';`), col);
  }
  for (const stmt of ["insert into notifications (recipient_id, type, title) values ('" + P.REC1.uid + "', 'new_enquiry', 'x');", "delete from notifications;"]) denied(run(P.REC1, stmt), stmt);
});
t("PREFERENCES: own preferences only, full cycle for an Active user, nothing for Disabled/Invited, never another user's", () => {
  assert.equal(n(P.REC1, "select count(*) from notification_preferences;"), 1);
  assert.equal(n(P.VIEW, "select count(*) from notification_preferences;"), 1);
  assert.equal(n(P.AM, "select count(*) from notification_preferences;"), 0);
  assert.equal(n(P.SA, "select count(*) from notification_preferences;"), 0, "not even a Super Admin reads other users' preferences");
  assert.ok(run(P.AM, `insert into notification_preferences (profile_id, event_key, in_app, email) values ('${P.AM.uid}', 'new_enquiry', true, false);`).ok);
  assert.ok(run(P.AM, `insert into notification_preferences (profile_id, event_key, in_app, email) values ('${P.AM.uid}', 'new_enquiry', true, false);
update notification_preferences set email = true where profile_id = '${P.AM.uid}';
delete from notification_preferences where profile_id = '${P.AM.uid}';`).ok);
  denied(run(P.AM, `insert into notification_preferences (profile_id, event_key, in_app, email) values ('${P.REC1.uid}', 'new_enquiry', true, false);`), "insert for someone else");
  assert.equal(upd(P.AM, "notification_preferences", "email = true", `profile_id = '${P.REC1.uid}'`), 0);
  denied(run(P.DIS, `insert into notification_preferences (profile_id, event_key, in_app, email) values ('${P.DIS.uid}', 'new_enquiry', true, false);`), "disabled insert");
  denied(run(P.INV, `insert into notification_preferences (profile_id, event_key, in_app, email) values ('${P.INV.uid}', 'new_enquiry', true, false);`), "invited insert");
  assert.equal(upd(P.REC1, "notification_preferences", "in_app = true", `profile_id = '${P.REC1.uid}'`), 1);
});
t("PREFERENCES: effective_notification_preferences is the caller's own, Active only, never anon", () => {
  const types = n(P.service, "select count(*) from notification_event_types;");
  assert.ok(types > 0);
  for (const who of ["SA", "AM", "REC1", "VIEW"]) assert.equal(n(P[who], "select count(*) from effective_notification_preferences;"), types, who);
  assert.equal(n(P.REC1, "select count(distinct profile_id) from effective_notification_preferences;"), 1);
  for (const who of ["INV", "DIS"]) assert.equal(n(P[who], "select count(*) from effective_notification_preferences;"), 0, who);
  denied(run(P.anon, "select count(*) from effective_notification_preferences;"));
  assert.equal(list(must(run(P.SA, "select reloptions::text from pg_class where relname = 'effective_notification_preferences';"))), "{security_invoker=true}");
});

// ------------------------------------------------------------------------------------------
// 4. Audit events and activity
// ------------------------------------------------------------------------------------------
t("AUDIT: only the Super Admin reads security audit events; nobody writes them through the API", () => {
  assert.equal(n(P.SA, "select count(*) from audit_events;"), 1);
  for (const who of ["AM", "REC1", "VIEW", "INV", "DIS"]) assert.equal(n(P[who], "select count(*) from audit_events;"), 0, who);
  denied(run(P.anon, "select count(*) from audit_events;"));
  for (const who of ["SA", "AM", "REC1"]) {
    denied(run(P[who], `insert into audit_events (actor_profile_id, action, entity_type, entity_id) values ('${P.REC2.uid}', 'forged', 'job', '${ID("000000000b01")}');`), `${who} insert`);
    denied(run(P[who], "update audit_events set action = 'x';"), `${who} update`);
    denied(run(P[who], "delete from audit_events;"), `${who} delete`);
  }
});
t("ACTIVITY: administrators read every event; Recruiters only events about records they can read; Viewers none; profile/security events are administrator-only", () => {
  const all = n(P.service, "select count(*) from activity_events;");
  assert.equal(all, 6);
  assert.equal(n(P.SA, "select count(*) from activity_events;"), all);
  assert.equal(n(P.AM, "select count(*) from activity_events;"), all);
  assert.equal(n(P.REC1, "select count(*) from activity_events;"), 5, "job, candidate, application, enquiry, staff request (not the profile event)");
  assert.equal(n(P.REC1, "select count(*) from activity_events where entity_type = 'profile';"), 0);
  assert.equal(n(P.VIEW, "select count(*) from activity_events;"), 0, "Viewers read no activity: descriptions are free text that could repeat restricted data");
  for (const who of ["INV", "DIS"]) assert.equal(n(P[who], "select count(*) from activity_events;"), 0, who);
  denied(run(P.anon, "select count(*) from activity_events;"));
});
t("ACTIVITY: an event about an archived record is hidden from a Recruiter exactly as the record is", () => {
  const r = must(run(P.service, `update candidates set archived_at = now() where id = '${ID("000000000c01")}';
${as(P.REC1)}
select count(*) from activity_events where entity_type = 'candidate';
${as(P.AM)}
select count(*) from activity_events where entity_type = 'candidate';`));
  assert.deepEqual(r.rows.slice(-2), ["0", "1"]);
});
t("ACTIVITY: no client writes activity events", () => {
  for (const who of ["SA", "AM", "REC1"]) {
    denied(run(P[who], `insert into activity_events (actor_profile_id, verb, entity_type, entity_id) values ('${P[who].uid}', 'x', 'job', '${ID("000000000b01")}');`), who);
    denied(run(P[who], "update activity_events set detail = 'rewritten';"), who);
    denied(run(P[who], "delete from activity_events;"), who);
  }
});

// ------------------------------------------------------------------------------------------
// Artefact check (needs the snapshots written by supabase/tests/local/setup.sh; set DB_TEST_OUT)
// ------------------------------------------------------------------------------------------
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
const OUT = process.env.DB_TEST_OUT ?? "";
const haveSnap = OUT && existsSync(`${OUT}/snapshot_5c_pre.txt`) && existsSync(`${OUT}/snapshot_5c.txt`);
test("the Phase 5C migration changed no data: every table identical; candidates differs only by the new, all-NULL created_by column",
  { skip: process.env.DB_TEST !== "1" || !haveSnap }, () => {
    const parse = (f) => Object.fromEntries(readFileSync(`${OUT}/${f}`, "utf8").trim().split("\n").map((l) => [l.split("|")[0], l]));
    const before = parse("snapshot_5c_pre.txt"), after = parse("snapshot_5c.txt");
    assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort(), "same set of tables");
    for (const k of Object.keys(before)) if (k !== "candidates") assert.equal(after[k], before[k], k);
    // candidates: recompute the fingerprint on the migrated database without the new column; it must equal the pre-migration one
    const cols = list(must(adminScript(`select string_agg('t.' || quote_ident(column_name), ', ' order by ordinal_position)
      from information_schema.columns where table_schema = 'public' and table_name = 'candidates' and column_name <> 'created_by';`)));
    const r = must(adminScript(`select 'candidates|' || count(*) || '|' || md5(coalesce(string_agg(row(${cols})::text, '|' order by row(${cols})::text), ''))
      from candidates t where t.created_by is null;
select count(*) from candidates where created_by is not null;`));
    assert.equal(r.rows[0], before.candidates, "same rows, same values, apart from the new column");
    assert.equal(r.rows[1], "0", "created_by was not backfilled");
  });

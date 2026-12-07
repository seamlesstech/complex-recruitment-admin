// Phase 5C: Viewer data minimisation. A Viewer reads NO operational base table (candidates, applications,
// enquiries, jobs, staff requests, employers, contacts, notes, documents), no other staff member's profile, no
// activity and no audit record, by ANY route the API exposes (base tables, embeds, views, functions, Storage).
// The operational oversight a Viewer needs (totals, pipeline, vacancy facts, references, statuses, sectors) comes
// from five allow-listed views restricted to an ACTIVE VIEWER, and team oversight from aggregate counts.
// Real SQL on the LOCAL throwaway PostgreSQL (see tests/db/_harness.mjs).
//
//   DB_TEST=1 DB_TEST_DB=cx_5c     node --test tests/db/viewer-privacy.test.mjs   (Phase 5C applied; default)
//   DB_TEST=1 DB_TEST_DB=cx_5c_pre node --test tests/db/viewer-privacy.test.mjs   (5B only: shows what the new tests detect)

import assert from "node:assert/strict";
import { t, ID, P, C, A, as, run, adminScript, must, denied, list, objects } from "./_harness.mjs";

const n = (p, sql) => Number(list(must(run(p, sql))));
const json = (p, sql) => list(must(run(p, sql)));
const J1 = ID("000000000b01");

// Everything personal, private or free-text in the fixtures: none of it may ever appear in a Viewer's results.
const PRIVATE = [
  // candidates and applicants
  "Test Candidate One", "Test Candidate Two", "Test Candidate Three", "cand.one@test.invalid", "cand.two@test.invalid",
  "cand.three@test.invalid", "0000 000001", "0000 000002", "0000 000003",
  // employer contacts
  "Test Contact Person", "Other Contact Person", "contact.one@test.invalid", "contact.two@test.invalid", "0000 111111", "0000 222222",
  "Synthetic Manager", "Synthetic Director",
  // enquiries
  "Private synthetic message", "Converted synthetic message", "Third Contact", "Converted Person", "third@test.invalid", "conv@test.invalid",
  "Synthetic subject",
  // staff-request requirement text (free text written by an employer)
  "Test staffing need", "Test need owned by",
  // activity details, notes
  "about Test Candidate One", "about an application", "about an enquiry", "about a staff request", "Synthetic security detail", "Note by ",
  // staff identity beyond the Viewer themselves
  "super.admin@test.invalid", "manager@test.invalid", "recruiter.one@test.invalid", "recruiter.two@test.invalid",
  "invited@test.invalid", "disabled@test.invalid", "Test Super Admin", "Test Manager", "Test Recruiter One", "Test Recruiter Two",
  "Test Invited", "Test Disabled",
];
const leaks = (s) => PRIVATE.filter((p) => s.includes(p));
const dump = (who, sql) => json(who, `select coalesce(jsonb_agg(to_jsonb(x))::text, '') from (${sql}) x;`);

const OPERATIONAL = ["candidates", "applications", "enquiries", "jobs", "staff_requests", "employers", "employer_contacts",
  "candidate_notes", "application_notes", "job_notes", "enquiry_notes", "staff_request_notes",
  "candidate_documents", "application_documents", "activity_events", "audit_events"];

// ------------------------------------------------------------------------------------------
// 1. Direct access: base tables, embeds, joins, column probes, functions, Storage
// ------------------------------------------------------------------------------------------
t("DIRECT: every operational base table returns nothing to a Viewer (rows filtered by the database, not the UI)", () => {
  for (const table of OPERATIONAL) assert.equal(n(P.VIEW, `select count(*) from ${table};`), 0, `${table} must be empty for a Viewer`);
});
t("DIRECT: no relationship or embed shape reveals a row (the joins PostgREST embeds compile to)", () => {
  for (const sql of [
    "select count(*) from applications a join candidates c on c.id = a.candidate_id",
    "select count(*) from jobs j left join applications a on a.job_id = j.id",
    "select count(*) from jobs j join employers e on e.id = j.employer_id",
    "select count(*) from staff_requests s join employer_contacts c on c.id = s.employer_contact_id",
    "select count(*) from enquiries q left join candidates c on c.id = q.converted_candidate_id",
    "select count(*) from profiles p join jobs j on j.owner_id = p.id",
    "select count(*) from candidates c join candidate_notes n on n.candidate_id = c.id",
  ]) assert.equal(n(P.VIEW, `${sql};`), 0, sql);
  assert.equal(objects(P.VIEW), "", "no CV objects in Storage");
});
t("DIRECT: column probes cannot extract data (filters on hidden columns match nothing; selecting the Auth email is denied)", () => {
  assert.equal(n(P.VIEW, "select count(*) from candidates where email like '%@%';"), 0);
  assert.equal(n(P.VIEW, "select count(*) from staff_requests where requirement_title is not null;"), 0);
  assert.equal(n(P.VIEW, "select count(*) from jobs where description is not null or summary is null;"), 0);
  for (const who of ["VIEW", "REC1", "AM", "SA"]) denied(run(P[who], "select email from profiles;"), `${who} profiles.email`);
  denied(run(P.VIEW, "select * from profiles;"), "select * includes email");
});
t("DIRECT: a Viewer reads only their own profile row, by any filter", () => {
  assert.equal(n(P.VIEW, "select count(*) from profiles;"), 1);
  assert.equal(n(P.VIEW, `select count(*) from profiles where id <> '${P.VIEW.uid}' or role <> 'viewer';`), 0);
  assert.deepEqual(leaks(dump(P.VIEW, "select id, display_name, initials, role, status from profiles")), []);
});
t("DIRECT: every function a Viewer can execute returns nothing private (helpers, document checks, note eligibility, team functions)", () => {
  const doc = list(must(adminScript("select id from candidate_documents limit 1;")));
  assert.equal(json(P.VIEW, `select public.staff_can_read_candidate_document('${doc}')::text;`), "false");
  assert.equal(json(P.VIEW, "select public.staff_can_read_candidate_document_object('candidates/x/y.pdf')::text;"), "false");
  assert.equal(json(P.VIEW, `select public.recruiter_may_manage_record('candidate', '${C.c03}')::text;`), "false");
  assert.equal(json(P.VIEW, "select public.is_admin_tier()::text || '/' || public.current_profile_role()::text;"), "false/viewer");
  assert.deepEqual(leaks(dump(P.VIEW, "select * from team_directory()").replaceAll("viewer@test.invalid", "")), []);
  assert.deepEqual(leaks(dump(P.VIEW, "select * from team_summary()")), []);
  // the intake and maintenance functions are not callable by any signed-in client
  for (const fn of ["submit_public_application", "attach_public_application_cv", "find_orphan_candidate_documents", "convert_enquiry"]) {
    const exists = json(P.service, `select count(*) from pg_proc where proname = '${fn}' and pronamespace = 'public'::regnamespace;`);
    if (exists !== "0") {
      assert.equal(json(P.service, `select bool_or(has_function_privilege('authenticated', oid, 'EXECUTE'))::text from pg_proc where proname = '${fn}' and pronamespace = 'public'::regnamespace;`), "false", fn);
    }
  }
});
t("DIRECT: writes by a Viewer are denied or match nothing on every operational table", () => {
  for (const [table, set] of [["candidates", "availability = 'working'"], ["applications", "status = 'reviewing'"], ["enquiries", "status = 'closed'"],
    ["jobs", "title = 'x'"], ["staff_requests", "urgency = 'urgent'"], ["employers", "name = 'x'"], ["employer_contacts", "name = 'x'"]]) {
    assert.equal(n(P.VIEW, `with u as (update ${table} set ${set} returning 1) select count(*) from u;`), 0, table);
  }
  denied(run(P.VIEW, `insert into candidate_notes (candidate_id, author_id, body) values ('${C.c01}', '${P.VIEW.uid}', 'x');`));
  denied(run(P.VIEW, `insert into employers (name) values ('x');`));
});

// ------------------------------------------------------------------------------------------
// 2. The Viewer views: allow-listed columns, Active Viewer only, no private data
// ------------------------------------------------------------------------------------------
const VIEWS = {
  viewer_candidates: ["id", "reference", "availability", "registered_at", "last_activity_at", "registration_source", "assigned", "sector_name", "application_count"],
  viewer_applications: ["id", "reference", "status", "source", "submitted_at", "assigned", "job_reference", "job_title", "employer_name", "sector_name"],
  viewer_enquiries: ["id", "reference", "type", "status", "source", "received_at", "assigned"],
  viewer_jobs: ["id", "reference", "title", "status", "publish_on_website", "closing_date", "created_at", "vacancies_count", "workplace_type", "employment_type", "assigned", "employer_name", "sector_name", "application_count"],
  viewer_staff_requests: ["id", "reference", "status", "urgency", "quantity_required", "quantity_filled", "submitted_at", "needed_by", "employment_type", "work_pattern", "source", "assigned", "employer_name", "sector_name"],
};
const FORBIDDEN_COLUMNS = ["candidate_id", "converted_candidate_id", "converted_staff_request_id", "employer_contact_id", "email", "phone", "full_name",
  "location", "message", "subject", "applicant_message", "contact_name", "company_free_text", "requirement_title", "duration", "pay_from", "pay_to",
  "summary", "description", "responsibilities", "requirements", "benefits", "application_instructions", "owner_id", "owner_name", "created_by", "staff_request_id"];
for (const [view, cols] of Object.entries(VIEWS)) {
  t(`VIEW ${view}: exposes exactly the allow-listed columns and none of the private ones`, () => {
    const got = json(P.service, `select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = '${view}';`);
    assert.equal(got, cols.join(","));
    for (const c of FORBIDDEN_COLUMNS) assert.ok(!cols.includes(c), `${view} must not expose ${c}`);
  });
  t(`VIEW ${view}: an Active Viewer reads rows and none of them contains private data`, () => {
    assert.ok(n(P.VIEW, `select count(*) from ${view};`) > 0, "operational oversight data is available to the Viewer");
    assert.deepEqual(leaks(dump(P.VIEW, `select * from ${view}`)), [], `${view} leaked`);
  });
  t(`VIEW ${view}: enforced for the intended role only: every other role, Invited, Disabled and anon get nothing`, () => {
    for (const who of ["SA", "AM", "REC1", "REC2", "INV", "DIS"]) assert.equal(n(P[who], `select count(*) from ${view};`), 0, who);
    denied(run(P.anon, `select count(*) from ${view};`), "anon");
    // a Viewer who is disabled loses the view immediately (Active status is checked inside the view)
    const r = must(run(P.service, `update profiles set status = 'disabled' where id = '${P.VIEW.uid}';\n${as(P.VIEW)}\nselect count(*) from ${view};`));
    assert.equal(list(r), "0");
  });
  t(`VIEW ${view}: a client cannot write through it`, () => {
    for (const who of ["VIEW", "REC1", "AM", "SA"]) {
      for (const sql of [`insert into ${view} select * from ${view} limit 0;`, `delete from ${view};`, `update ${view} set ${cols[1]} = ${cols[1]};`]) {
        const r = run(P[who], sql);
        // 42501 no privilege; 55000/0A000 the view is not updatable (checked before privileges)
        assert.ok(!r.ok && ["42501", "55000", "0A000"].includes(r.code), `${who} ${sql}: ${r.ok ? "succeeded" : r.code + " " + r.message}`);
      }
    }
  });
}
t("VIEW: counts match the true non-archived operational data; archived records are excluded", () => {
  for (const [view, table] of [["viewer_candidates", "candidates"], ["viewer_applications", "applications"], ["viewer_enquiries", "enquiries"],
    ["viewer_jobs", "jobs"], ["viewer_staff_requests", "staff_requests"]]) {
    assert.equal(n(P.VIEW, `select count(*) from ${view};`), n(P.service, `select count(*) from ${table} where archived_at is null;`), view);
    assert.equal(n(P.VIEW, `select count(*) from ${view} where reference is null;`), 0, `${view} references present`);
  }
  const archived = must(run(P.service, `update candidates set archived_at = now() where id = '${C.c01}';
update applications set archived_at = now() where id = '${A.a01}';
update jobs set archived_at = now() where id = '${J1}';
${as(P.VIEW)}
select (select count(*) from viewer_candidates where id = '${C.c01}') || '/' || (select count(*) from viewer_applications where id = '${A.a01}') || '/' || (select count(*) from viewer_jobs where id = '${J1}');`));
  assert.equal(list(archived), "0/0/0");
});
t("VIEW: pipeline oversight is computable (status, assignment, per-vacancy, per-sector and CPC-type counts)", () => {
  assert.ok(n(P.VIEW, "select count(*) from (select status, assigned, count(*) from viewer_applications group by 1, 2) x;") >= 1);
  assert.equal(n(P.VIEW, `select application_count from viewer_jobs where id = '${J1}';`), n(P.service, `select count(*) from applications where job_id = '${J1}' and archived_at is null;`));
  assert.ok(n(P.VIEW, "select count(*) from (select sector_name, count(*) from viewer_candidates group by sector_name) x;") >= 1);
  assert.ok(n(P.VIEW, "select count(*) from viewer_enquiries where type = 'cpc_training';") >= 1, "CPC training enquiries are counted (type only, never content)");
  assert.ok(n(P.VIEW, "select count(*) from viewer_staff_requests where not assigned;") >= 1);
});
t("VIEW: hidden columns cannot be selected, filtered or ordered on", () => {
  for (const sql of ["select full_name from viewer_candidates;", "select email from viewer_applications;", "select message from viewer_enquiries;",
    "select requirement_title from viewer_staff_requests;", "select description from viewer_jobs;", "select owner_id from viewer_jobs;",
    "select * from viewer_candidates where email = 'cand.one@test.invalid';", "select * from viewer_jobs order by owner_id;"]) {
    assert.equal(run(P.VIEW, sql).code, "42703", sql);
  }
});
t("VIEW: every Viewer view is security_barrier and filters on the Viewer role inside the view", () => {
  for (const view of Object.keys(VIEWS)) {
    const r = must(adminScript(`select (select 'security_barrier=true' = any (coalesce(reloptions, '{}')) from pg_class where oid = 'public.${view}'::regclass)::text
  || '/' || (pg_get_viewdef('public.${view}'::regclass) like '%current_profile_role() = ''viewer''%')::text;`));
    assert.equal(list(r), "true/true", view);
  }
});
t("VIEW: a leaky caller-supplied function sees no row ahead of the view's filter", () => {
  // A function in a WHERE clause runs only on rows that already passed the barrier: an Invited caller (no role) probing gets nothing.
  const r = must(run(P.INV, "select count(*) from viewer_candidates where (select pg_catalog.length(reference) > 0);"));
  assert.equal(list(r), "0");
});

// ------------------------------------------------------------------------------------------
// 3. Staff requests, jobs, team, activity: the remaining surfaces
// ------------------------------------------------------------------------------------------
t("STAFF REQUESTS: a Viewer sees no contact name, phone, email, requirement text, location, pay or correspondence, by table or view", () => {
  assert.deepEqual(leaks(dump(P.VIEW, "select * from viewer_staff_requests")), []);
  assert.equal(n(P.VIEW, "select count(*) from staff_requests;"), 0);
  assert.equal(n(P.VIEW, "select count(*) from employer_contacts;"), 0);
  assert.equal(n(P.VIEW, "select count(*) from staff_request_notes;"), 0);
});
t("JOBS: a Viewer sees vacancy facts only: no description text, pay, staff-request link, owner identity or embeds into private tables", () => {
  const rows = dump(P.VIEW, "select * from viewer_jobs");
  assert.deepEqual(leaks(rows), []);
  assert.ok(!/"(summary|description|pay_from|owner_id|created_by|staff_request_id)"/.test(rows));
  assert.equal(n(P.VIEW, "select count(*) from jobs;"), 0);
  assert.equal(n(P.VIEW, "select count(*) from public_jobs;"), n(P.anon, "select count(*) from public_jobs;"), "the public listing is the same for everyone");
});
t("TEAM: a Viewer receives only their own account and aggregate counts; administrators and Recruiters keep the directory", () => {
  assert.equal(json(P.VIEW, "select string_agg(display_name || '|' || coalesce(email, '-'), ',') from team_directory();"), "Test Viewer|viewer@test.invalid");
  assert.equal(json(P.VIEW, "select string_agg(role || '=' || active_members, ',' order by role) from team_summary();"), "super_admin=1,admin_manager=1,recruiter=2,viewer=1");
  assert.equal(n(P.SA, "select count(*) from team_directory();"), 7);
  assert.equal(n(P.AM, "select count(*) from team_directory() where email is null;"), 0);
  assert.equal(n(P.REC1, "select count(*) from team_directory() where status <> 'active';"), 0, "Recruiters see Active colleagues only");
  for (const who of ["INV", "DIS"]) {
    assert.equal(n(P[who], "select count(*) from team_directory();"), 0, who);
    assert.equal(n(P[who], "select count(*) from team_summary();"), 0, who);
  }
  denied(run(P.anon, "select * from team_directory();"));
});
t("ACTIVITY: a Viewer reads no activity at all, so a free-text description can never repeat restricted data; others follow record access", () => {
  assert.equal(n(P.VIEW, "select count(*) from activity_events;"), 0);
  // even an event about a vacancy with a deliberately private description stays hidden from the Viewer
  const r = must(run(P.service, `insert into activity_events (actor_profile_id, verb, entity_type, entity_id, detail) values ('${P.AM.uid}', 'noted', 'job', '${J1}', 'mentions Test Candidate One');
${as(P.VIEW)}
select count(*) from activity_events;`));
  assert.equal(list(r), "0");
  assert.equal(json(P.REC1, "select string_agg(distinct entity_type, ',' order by entity_type) from activity_events;"), "application,candidate,enquiry,job,staff_request");
  assert.equal(json(P.AM, "select string_agg(distinct entity_type, ',' order by entity_type) from activity_events;"), "application,candidate,enquiry,job,profile,staff_request");
  for (const who of ["SA", "AM", "REC1", "VIEW"]) denied(run(P[who], `insert into activity_events (actor_profile_id, verb, entity_type) values ('${P[who].uid}', 'fabricated', 'job');`), `${who} insert`);
});
t("AUDIT: only a Super Admin reads audit events; nobody writes, edits or deletes them from a client", () => {
  assert.equal(n(P.SA, "select count(*) from audit_events;"), 1);
  for (const who of ["AM", "REC1", "REC2", "VIEW", "INV", "DIS"]) assert.equal(n(P[who], "select count(*) from audit_events;"), 0, who);
  denied(run(P.anon, "select count(*) from audit_events;"));
  for (const who of ["SA", "AM", "REC1", "VIEW"]) {
    denied(run(P[who], `insert into audit_events (actor_profile_id, action, entity_type) values ('${P[who].uid}', 'fabricated', 'job');`), `${who} insert`);
    denied(run(P[who], `update audit_events set action = 'x';`), `${who} update`);
  }
  for (const who of ["SA", "AM"]) denied(run(P[who], "delete from audit_events;"), `${who} delete`);
});
t("NOTIFICATIONS: own-only, Active-only, read_at the only writable column; preferences own-only", () => {
  assert.equal(n(P.VIEW, "select count(*) from notifications;"), 1, "a Viewer reads their own");
  assert.equal(n(P.REC2, "select count(*) from notifications;"), 0);
  assert.equal(n(P.SA, "select count(*) from notifications;"), 0, "not even a Super Admin's client session reads another user's");
  assert.equal(n(P.DIS, "select count(*) from notifications;"), 0, "a Disabled account with a still-valid token reads nothing");
  assert.equal(n(P.AM, "select count(*) from notification_preferences;"), 0);
  assert.equal(n(P.REC1, "select count(*) from effective_notification_preferences where profile_id <> auth.uid();"), 0);
  assert.equal(n(P.VIEW, `with u as (update notifications set read_at = now() returning 1) select count(*) from u;`), 1);
  denied(run(P.VIEW, `update notifications set title = 'forged';`));
  denied(run(P.VIEW, `insert into notifications (recipient_id, type, title) values ('${P.VIEW.uid}', 'x', 'forged');`));
  denied(run(P.anon, "select count(*) from notifications;"));
});

// ------------------------------------------------------------------------------------------
// 4. Regressions: what must keep working for everyone else
// ------------------------------------------------------------------------------------------
t("REGRESSION: administrators and Recruiters read the operational tables exactly as before (notes now follow record access)", () => {
  for (const who of ["SA", "AM"]) {
    for (const table of ["candidates", "applications", "enquiries", "jobs", "staff_requests", "employers", "employer_contacts"]) {
      assert.equal(n(P[who], `select count(*) from ${table};`), n(P.service, `select count(*) from ${table};`), `${who} ${table}`);
    }
  }
  for (const who of ["REC1", "REC2"]) {
    for (const table of ["candidates", "applications", "enquiries", "jobs", "staff_requests", "employers", "employer_contacts"]) {
      assert.equal(n(P[who], `select count(*) from ${table};`), n(P.service, `select count(*) from ${table} where archived_at is null;`), `${who} ${table}`);
    }
  }
  assert.ok(n(P.REC1, "select count(*) from application_notes;") >= 1);
});
t("REGRESSION: the previous CV protections hold", () => {
  assert.equal(n(P.VIEW, "select count(*) from candidate_documents;"), 0);
  assert.equal(objects(P.VIEW), "");
  assert.equal(objects(P.anon), "");
  assert.ok(n(P.AM, "select count(*) from candidate_documents;") >= 1);
});
t("REGRESSION: Register Interest, staff requests and every enquiry type keep working through the trusted service role; anonymous callers read nothing", () => {
  const r = must(run(P.service, `insert into candidates (id, full_name, email, registration_source) values ('${ID("000000000c94")}', 'Reg Interest', 'reg.interest@test.invalid', 'Register Interest');
insert into enquiries (id, contact_name, email, type, message, source) values ('${ID("00000000ee10")}', 'CPC Person', 'cpc@test.invalid', 'cpc_training', 'CPC enquiry', 'Website');
select (select count(*) from candidates where id = '${ID("000000000c94")}') || '/' || (select count(*) from enquiries where id = '${ID("00000000ee10")}');`));
  assert.equal(list(r), "1/1");
  denied(run(P.anon, `insert into enquiries (contact_name, email, type, message) values ('x', 'x@test.invalid', 'general', 'x');`));
  for (const rel of ["candidates", "jobs", "staff_requests", "viewer_candidates", "viewer_jobs"]) denied(run(P.anon, `select count(*) from ${rel};`), rel);
  assert.equal(n(P.anon, "select count(*) from public_jobs;"), 2);
});
t("REGRESSION: a Viewer promoted to Recruiter gets operational access at once (and the views go dark for them); a Recruiter demoted to Viewer loses it at once", () => {
  const up = must(run(P.service, `update profiles set role = 'recruiter' where id = '${P.VIEW.uid}';
${as(P.VIEW)}
select ((select count(*) from candidates) > 0 and (select count(*) from jobs) > 0 and (select count(*) from viewer_jobs) = 0)::text;`));
  assert.equal(list(up), "true");
  const down = must(run(P.service, `update profiles set role = 'viewer' where id = '${P.REC1.uid}';
${as(P.REC1)}
select (select count(*) from candidates) + (select count(*) from jobs) + (select count(*) from staff_requests) + (select count(*) from employer_contacts) + (select count(*) from application_notes) + (select count(*) from profiles where id <> auth.uid());`));
  assert.equal(list(down), "0");
});

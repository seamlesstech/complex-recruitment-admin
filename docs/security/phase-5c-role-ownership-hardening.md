# Phase 5C — Staff profile security, consistent ownership and role permission hardening

Migration: `supabase/migrations/20261203120000_staff_security_ownership_and_viewer_privacy.sql`
Status: **applied to production on 2026-12-07** (Admin build `3c4d3c4` deployed and verified first, then this migration alone, in one transaction). The record is section 20. Before this phase production was at app `c7ad643`, docs `1596ddb`, 29 applied migrations (latest `20261202130000_candidate_document_access_control.sql`); Phases 5A and 5B are applied and verified in production.

Forward-only. Creates no table, deletes and rewrites no row, modifies none of the 29 applied migrations. The only schema
addition is a nullable `candidates.created_by`, left `NULL` for every existing row (no fabricated backfill). A `DO $verify$`
self-check at the end rolls back the whole migration unless the end state is exactly the intended one.

Evidence labels: **[source]** read from code/SQL; **[local]** executed on the local PostgreSQL 17 harness (privileges, RLS, triggers,
functions, concurrent sessions: **not** GoTrue, PostgREST or Storage); **[build]** type-check, lint and production build;
**[prod]** verified on production (section 20); **[prod-sim]** SQL role simulation on production inside a rolled-back transaction
(`set local role` + JWT claims; real Postgres, but **not** a real GoTrue/PostgREST session); **[untested]** not tested.

## 1. How the migration is organised

| § | Area | Mechanism |
|---|---|---|
| 0 | Provenance column | `candidates.created_by` (nullable, never backfilled) |
| 1 | Staff profiles | column privileges, one self-only update policy, protective triggers, derived initials, last-Super-Admin guard |
| 2 | Ownership | `guard_record_owner()` on jobs, staff requests, enquiries; recruiter insert policies |
| 3 | Provenance | `stamp_created_by`, `stamp_internal_source`, `guard_identity_immutable`, `guard_archive_admin_only` |
| 4 | Jobs | `guard_job_rules()` (publication needs ownership; status lifecycle) |
| 5 | Enquiries / staff requests | column-level UPDATE grants; `guard_enquiry_conversion()` |
| 6 | Employers / contacts | column grants; admin-tier write policies; contact read policy (no Viewer access) |
| 7 | Notes | `recruiter_may_manage_record()`; select/insert/update policies and `guard_note_update()` on all five note tables |
| 8 | Viewer | Viewers lose every operational table and colleagues' profiles; five allow-listed `security_barrier` views; `team_directory()`, `team_summary()` |
| 9 | Activity / audit / notifications | policy changes; `effective_notification_preferences` recreated |

Session-only rules key on `auth.uid()` being non-null. Service-role connections (the Website, invitations, onboarding) and the SQL
editor have a null `auth.uid()` and are trusted, exactly as in 5A/5B. Two integrity rules apply to **everyone**: the eligible-assignee
rule and the last-active-Super-Admin rule.

## 2. Staff profile security [local: `staff-security.test.mjs`, 43 tests]

* A signed-in member can change **only** `display_name` and `avatar_url` on **their own** row, and only while Active. Column privileges
  enforce it; `protect_profile_privileged_fields()` is the defence in depth (id, email, role, status, `invited_at`, `joined_at`, `created_at` raise `profile_field_protected`).
* `initials` is **derived** from the name (single word → first two letters; otherwise first letter of the first and last word; blank → `?`) and cannot be written.
* Name: 1–80 characters, no control characters. Avatar: `https://` only, no whitespace/control characters, ≤ 2048. Violations raise `invalid_profile_field` (23514).
* Nobody edits another profile through the API, including Managers and Super Admins. Role and status changes remain a service-role/SQL-editor operation (the invite and onboarding flows keep working unchanged).
* The last active Super Admin cannot be demoted, disabled, invited-back or deleted by **any** path, service role included (advisory-lock serialised, so two concurrent demotions cannot both succeed).
* `profiles.email` is **not selectable by any client role**. Staff emails come from `team_directory()` (see §8).
* A Viewer reads **only their own** profile row; other Active roles read colleagues' non-sensitive columns (names on owned records).

### 2a. Last-Super-Admin integrity [local, real concurrent sessions]

`guard_last_super_admin` takes a transaction advisory lock before counting, so concurrent changes serialise. Tested with two separate
`psql` sessions (service role, the most privileged path) each holding its transaction open (`pg_sleep`) while the other runs, on a
database with exactly two Active Super Admins:

| Scenario | Outcome |
|---|---|
| demote both Super Admins concurrently | one commits, the other fails `last_super_admin_protected` (23514); exactly one Active Super Admin remains |
| disable both concurrently | same |
| demote one while disabling the other | same |
| delete both (committed, throwaway Super Admins) | one deletion commits, the other is refused; one remains |

Legitimate administration is not obstructed: with two or more Active Super Admins one may be demoted or disabled, a third may be
promoted, and Managers/Recruiters/Viewers are freely changed. Deletion of an Auth user whose profile still owns records is stopped by
the existing foreign keys (`on delete restrict`), never by silent reassignment. Synthetic accounts only.

## 3. Final ownership rules by module [local: `role-ownership.test.mjs`, 87 tests]

Identical in **jobs, candidates, applications, staff requests, enquiries**.

| Action | Super Admin / Manager | Recruiter | Viewer / Invited / Disabled / anon |
|---|---|---|---|
| Create | owner anyone eligible, or none | owner none or **self** | denied |
| Claim an unassigned record | yes | yes (unassigned → self) | denied |
| Edit | any record | own or unassigned | denied |
| Release | any | own only | denied |
| Reassign | any → any eligible | **never** (cannot take another Recruiter's record, cannot give a record to anyone else) | denied |
| Archive / restore | yes | **no** (`archive_admin_only`) | denied |
| Hard delete | nobody | nobody | nobody |

* **Eligible assignee** = an **Active** Super Admin, Manager or Recruiter. Viewer, Invited, Disabled and unknown ids are refused for every caller (service role included): `owner_not_eligible` (23514) or the foreign key (23503).
* Records already owned by an account that is no longer eligible are **never reassigned automatically** and stay editable; an administrator can reassign or release them.
* The 5B application claim rule is preserved: a Recruiter may claim an application only when its candidate is unassigned or already theirs.
* **Concurrent claims** do not silently overwrite: with two real sessions, one wins, the other updates zero rows and is told so (jobs, staff requests, enquiries tested with committed throwaway rows; candidates and applications by the 5B suite).

## 4. Authorship and provenance [local]

Ownership, creation, last modification and source of intake are separate facts.

| Fact | How it is recorded | Protection |
|---|---|---|
| Owner | `owner_id` | rules above |
| Creator | `created_by` on jobs, employers, **candidates (new)** | stamped from the session on insert (a forged value is overwritten); immutable through a session. `NULL` = public intake or pre-existing row |
| Source of intake | `registration_source` (candidates), `source` (applications, enquiries, staff requests) | a session-created row is stamped `Complex Admin (internal)` by the database; a session cannot claim `Website`, and cannot rewrite it. Service-role intake keeps the Website's own value |
| Last modification | `updated_at` only | **the identity of the last modifier is not recorded**; it needs audit events (Phase 5F). Not fabricated |
| Identifiers | `id`, `reference` | immutable through a session |

Public intake (`submit_public_application`, CV attach, Register Interest, staff requests, enquiries) needs no staff profile and
writes accurate provenance: `created_by` and `owner_id` stay `NULL`.

## 5. Job publication [local]

* A Recruiter creates, saves drafts, edits their own or unassigned vacancies, **claims** an unassigned vacancy (assigns it to themselves), publishes **their own** vacancies, unpublishes, closes and reopens.
* Publishing (`status = open` and `publish_on_website`) by a non-administrator requires being the owner: `job_publish_requires_owner`. A Recruiter cannot publish an unassigned or another Recruiter's vacancy, and cannot publish on creation without owning it.
* Status lifecycle implemented by the Admin app and now enforced: `draft → open`, `open → closed`, `closed → open`. No return to draft, no `draft → closed`, no creating a closed vacancy (`invalid_job_status_transition`). Trusted contexts are not restricted.
* `public_jobs` is unchanged: it lists exactly the open, published, non-archived vacancies; publishing and unpublishing move vacancies in and out.
* No managerial approval workflow was added (product decision: none requested). No hard deletion for anyone.

## 6. Staff requests and enquiries [local]

* Staff may change **status, owner, urgency, filled count** (staff requests) and **status, owner, read state** (enquiries). Intake content (contact, message, type, subject, source, employer, requirement, quantity required, dates, reference) is not editable through the API by anyone.
* Every enquiry type (including `cpc_training`) stays readable and routable. `quantity_filled ≤ quantity_required` still holds.
* A **converted** enquiry stays converted, and a direct update cannot fake a conversion or re-point its candidate/staff-request link (`enquiry_conversion_protected`). Re-saving the locked status (what the UI rail does) is not a transition; ownership of a converted enquiry can still change.
* The future conversion workflow must be a trusted function (service role or `SECURITY DEFINER`); nothing in the Admin app converts today.

## 7. Employers and contacts [local]

| | Super Admin / Manager | Recruiter | Viewer |
|---|---|---|---|
| Employers: read | yes | yes (non-archived) | **no** (employer names appear only inside the Viewer views) |
| Employers: create | yes | yes (the job editor's inline "new client") | no |
| Employers: edit, archive | yes | **no** | no |
| Contacts: read | yes | yes (non-archived) | **no** |
| Contacts: create, edit, archive | yes | **no** | no |

The staff-request detail embed (`employer_contacts`) still resolves for administrators and Recruiters. The Website creates employers and
contacts with the service role and is unaffected.

## 8. Viewer data-access architecture [local: `viewer-privacy.test.mjs`, 41 tests]

RLS filters rows, not columns, so a "safe subset" cannot be produced by hiding fields in the UI. A Viewer therefore reads **no**
operational base table: `candidates`, `applications`, `enquiries`, `jobs`, `staff_requests`, `employers`, `employer_contacts`, all five
note tables, documents, `activity_events`, audit and Storage all return zero rows (or are denied), including through relationship
embeds. Colleagues' profiles are hidden; a Viewer reads only their own. The Viewer reads five allow-listed views:

| View | Columns (nothing else) |
|---|---|
| `viewer_candidates` | id, reference, availability, registered_at, last_activity_at, registration_source, assigned, sector_name, application_count |
| `viewer_applications` | id, reference, status, source, submitted_at, assigned, job_reference, job_title, employer_name, sector_name |
| `viewer_enquiries` | id, reference, type, status, source, received_at, assigned |
| `viewer_jobs` | id, reference, title, status, publish_on_website, closing_date, created_at, vacancies_count, workplace_type, employment_type, assigned, employer_name, sector_name, application_count |
| `viewer_staff_requests` | id, reference, status, urgency, quantity_required, quantity_filled, submitted_at, needed_by, employment_type, work_pattern, source, assigned, employer_name, sector_name |

* Each view is `security_barrier`, filters `archived_at is null` **and** `current_profile_role() = 'viewer'` inside the view. That function
  returns NULL for Invited and Disabled accounts, so only an **Active Viewer** gets rows; administrators, Recruiters, Invited, Disabled and
  anonymous callers get none (they use the base tables, or nothing). Granted to `authenticated` only; not writable (insert/update/delete
  refused). A caller-supplied leaky function cannot see filtered rows.
* Ownership is exposed only as `assigned` (true/false), never who. No candidate/job/staff-request link, person name, email, phone,
  location, message, subject, company free text, requirement title or description, pay, duration, application instructions, internal
  notes or documents.
* **Jobs review**: published and unpublished vacancies alike expose only the columns above; description, summary, responsibilities,
  requirements, benefits, pay, location, application instructions, `staff_request_id`, owner and creator are excluded.
* **Staff requests review**: contact (`employer_contact_id` and the embedded contact), `requirement_title`, location, pay, duration and
  owner are excluded; the list shows "Details restricted for your role" in place of the requirement.
* **Team**: `team_directory()` returns the caller's own row only to a Viewer (with their own email); `team_summary()` returns Active
  members per role (no names, emails or ids) to any Active caller. Recruiters see Active colleagues plus themselves, with emails;
  administrators see everyone. Account settings keep working: a Viewer still reads and edits their own name/avatar.
* **Activity and notifications**: a Viewer reads **no** activity events, even when one describes a job or staff request, so a future
  `detail` text cannot leak through this path. Notifications and preferences remain own-rows-only for every role. The tables are empty
  today; the tests insert synthetic events carrying private text to prove the policy, rather than relying on emptiness.

### 8a. Application behaviour for a Viewer [source + build + static guards]

* Lists (Candidates, Applications, Enquiries, Jobs, Staff Requests), the Dashboard counts and recent panels read **only** the views via
  `src/lib/viewer/projection.ts`. **There is no fallback to a base table**: if a view is missing (the short window after the app deploy
  and before the migration) the Viewer sees an empty list or 0; any other error fails the page. The Team page, without
  `team_directory()`, gives a Viewer only their own row; the full-roster fallback exists only for non-Viewers on the pre-5C database.
* Detail and editor pages for candidates, applications, enquiries, staff requests and vacancies (edit and new) render
  `RestrictedDetail` **before** any record query, so nothing private is fetched, rendered or serialised. "Create job" is hidden.
* Owners are shown as "Assigned" / "Unassigned"; applicants as "Applicant <reference>"; Viewers get no per-person workload.

## 9. Final role permissions matrix

| Capability | Super Admin | Manager | Recruiter | Viewer |
|---|---|---|---|---|
| Read candidates / applications / enquiries / jobs / staff requests | all | all | non-archived | **views only** |
| Read employers / contacts | all | all | non-archived | none |
| Candidate CVs and files | all | all | assigned (5B) | none |
| Create candidate/application/job/staff request/enquiry | any owner | any owner | self or unassigned | no |
| Claim unassigned, release own | yes | yes | yes | no |
| Assign to others, reassign | yes | yes | **no** | no |
| Archive / restore | yes | yes | no | no |
| Publish vacancy | any | any | own | no |
| Employers: create / edit-archive | yes / yes | yes / yes | yes / no | no / no |
| Contacts: read / write | yes / yes | yes / yes | yes / no | no / no |
| Notes: read | all (incl. soft-deleted) | all (incl. soft-deleted) | non-deleted, on records they may manage | **none** |
| Notes: add | any record | any record | records they may manage | no |
| Notes: edit body | own notes | own notes | own notes, while they may manage the record | no |
| Notes: soft-delete / restore | yes / yes | yes / yes | **no** | no |
| Edit own display name / avatar | yes | yes | yes | yes |
| Change anyone's role/status/email through API | **no** | no | no | no |
| Team roster | everyone, with emails | everyone, with emails | Active + self, with emails | **own row + per-role totals** |
| Security audit events | **yes** | no | no | no |
| Activity | all | all | per record access | **none** |
| Own notifications / preferences | yes | yes | yes | yes |

"Records they may manage" (`recruiter_may_manage_record`) = non-archived and assigned to the Recruiter or unassigned; for an application,
assigned to them, or unassigned with its candidate unassigned or theirs (the 5B claim rule).

## 10. Notes [local]

* Administrators read every operational note (including soft-deleted ones, so they can restore), add notes to any record, and may
  soft-delete or restore. They **cannot** rewrite another author's body or any attribution (`note_edit_author_only`,
  `note_attribution_protected`).
* A Recruiter reads non-deleted notes only on records they may manage (above), adds notes there as themselves (impersonation refused),
  and edits only their own notes, and only while they may still manage the record (reassigning the record away ends the right). They
  cannot soft-delete or restore (`note_delete_admin_only`, 42501). **Seeing a CV linked to an application grants no note access.**
* Viewers: no note access at all.
* Attribution (`author_id`, `created_at`, parent, `id`) never changes; `edited_at` is stamped by the database. No hard deletion. Existing
  notes and authorship are preserved; nothing is rewritten by the migration. No correction UI and no audit trail were added.

## 11. Activity, audit, notifications [local]

Audit events: Super Admin only (Managers no longer read them); no client can write them. Activity: administrators all; Recruiters per the
access rules of the record described; Viewers none; profile/security events administrator-only. Notifications and preferences: own rows
only, only while Active, `read_at` the only updatable column; `effective_notification_preferences` is own-only. **No event writers were
added** (Phase 5F).

## 12. Profile and authentication compatibility [source + local + unit]

Every query that selected `profiles.email` was reviewed:

| Path | Before | Now |
|---|---|---|
| Sign-in (`signInAction`) | `profiles.status` | unchanged (`status` is granted) |
| Active-profile check / protected layout (`resolveCurrentProfile`) | `… email …` from profiles | `id, display_name, initials, role, status`; email from the verified token claims (`emailFromClaims`), **display only** |
| Team roster | `profiles` incl. email | `team_directory()` (role-aware) |
| Invite duplicate pre-check | session read of `profiles.email` | service role (Super Admin-only action), any status (Active, Invited, Disabled all detected) |
| Resend invitation, onboarding eligibility | service role | unchanged |
| Password change re-authentication | `profile.email` | Auth server's address via `auth.getUser()`, same user id required before and after re-authentication |
| Owner selectors, embeds (`owner:/author:/actor:/created_by` → `profiles(display_name)`) | display_name | unchanged (granted columns only) |

Email claim behaviour: **present** → shown in the shell and Settings; **absent** → empty (a dash), nothing fails; **stale or different**
from `profiles.email` (e.g. after an Auth email change, until the token refreshes) → only the display is affected. Identity is always the
claims `sub`; no authorisation, invitation or account-administration decision uses the claim or any client-supplied email. Unit-tested
(`tests/phase5c-app.test.mjs`) and guarded statically: no session-level `profiles` select names `email` except the non-Viewer,
pre-migration Team fallback.

## 13. Application changes [source + build]

* Owner selectors in **every** module offer only eligible active assignees (`getAssignableOwnerOptions`); `getOwnerOptions` was removed.
* Viewer paths as in §8a; the removed per-vacancy count view is replaced by `viewer_jobs.application_count`.
* Clear messages for ownership conflicts, ineligible assignees, publication without ownership, invalid job transitions, converted
  enquiries, archive restrictions and zero-row (RLS-filtered) updates; raw database errors are never shown.
* `candidates.created_by`, the five views, `team_directory` and `team_summary` were added to `database.types.ts` by hand.

## 14. Deployment: app first, migration second

**The migration is NOT safe to apply before the new app.** With the pre-5C app, `resolveCurrentProfile` would fail (`select … email` on
`profiles` is denied): every signed-in user would be redirected to `/login?inactive=1`. The new app works on both databases:

* **5B database** (between deploy and migration): administrators and Recruiters behave exactly as before (Team via the old read). A
  Viewer sees empty lists, zeros and their own Team row: deliberately restrictive, never a base-table fallback.
* **5C database**: as described above.

Sequence: read-only preflight → deploy app → verify on 5B database → transactional dry run → atomic apply with the migration-history
row in the same transaction → `notify pgrst, 'reload schema'` → verification.

## 15. Security-preserving recovery strategy

* Free plan, **no backups**; the migration changes no data, so there is nothing to restore. Snapshot comparison: every table identical
  except `candidates`, which differs only by the new all-`NULL` `created_by` column.
* **Before** the migration: a failure leaves the database unchanged (single transaction, self-check).
* **After** the migration: **do not redeploy the pre-5C build** (it cannot resolve profiles). Redeploying the reviewed 5C build is safe.
  Fix forward with a small, targeted migration or app change for the failing object. If necessary, temporarily **deny** the affected
  operation (e.g. return an empty Viewer list, disable a button) rather than expose data. **Never**: re-grant `profiles` table-wide
  select, restore Viewer base-table access, restore broad Recruiter CV or note access, disable RLS, or re-grant excessive privileges.
* Pre-change schema, policy, grant and function definitions are kept outside Git (`~/complex-recruitment-preflight-phase5c/`) for
  reference only. They are **not** a backup and must not be replayed wholesale.
* The service-role paths used by the Website are untouched by design.

## 16. Product decisions (approved)

Recruiters see only Active colleagues; employer contacts are created and edited only by Super Admins and Managers; archiving is
administrator-only; enquiry conversion requires a trusted workflow (none exists yet); Recruiters cannot delete notes; records owned by
ineligible staff are not reassigned automatically. Workload transfer and offboarding: Phase 5E (not built).

## 17. Phase 5F dependencies

Real audit and activity **writers** must be trusted `SECURITY DEFINER` functions (never client inserts). Event payload requirements:
`activity_events.detail` and `verb` must never carry personal data (names, emails, phones, messages, CV content) or owner identity
beyond the profile id; per-record events must reference the record so that the read policy can apply the originating record's access;
Viewers read no activity (if Viewer activity is ever wanted, it needs its own allow-listed projection); audit events stay Super
Admin-only; notification payloads must be addressed to one profile and carry no data the recipient cannot read; retention to be decided.

## 18. Test reconciliation

| Suite | Database | Result |
|---|---|---|
| 5A `security-regression` | `cx_before` / `cx_after` / `cx_5b` / `cx_5c_base` | 92 (35 fail: the defects 5A fixes) / **127** / **127** / **127** of 127 |
| 5B `document-access` | `cx_5bfx` / `cx_5c` | 91 / 91 |
| 5B `ownership-integrity` | `cx_5bfx` / `cx_5c` | 30 / 30 |
| 5C `staff-security` | `cx_5c` / `cx_5c_pre` | **43** / 5 (38 fail: they detect the change) |
| 5C `role-ownership` | `cx_5c` / `cx_5c_pre` | **87** / 48 (39 fail) |
| 5C `viewer-privacy` | `cx_5c` / `cx_5c_pre` | **41** / 3 (38 fail) |
| `npm run test:db` (with `DB_TEST_OUT`) | defaults | **419 / 419**, 0 skipped |
| `npm test` | none | **114 / 114** |

The earlier "125" for the 5A suite was 127 with the two snapshot-artefact tests skipped (no `DB_TEST_OUT`). With artefacts nothing is
skipped. The 5A suite is pinned to the 5A dataset: on `cx_5c_base` (5A fixtures + 5B + 5C migrations) it passes 127/127; on `cx_5c`
(5B fixtures) it differs only in fixture counts and is not a target. Three 5A tests are parameterised for 5C, each for an approved
tightening and each **with a positive check of the replacement path**: Viewer base-table reads 0 → `viewer_*` views return the 5A counts;
Viewer roster 7 → own row 1 plus `team_summary()` totals equal the Active count; REC2's read of a note on REC1's assigned candidate
1 → 0. Earlier 5C changes (Viewer personal tables 0, Manager audit 0, Recruiter note on c3, Super Admin direct role change denied) are
parameterised the same way. No test was removed or skipped; no 5A or 5B assertion was weakened for another role.

## 19. Remaining risks and limitations

* The harness models Postgres privileges, RLS, triggers, functions and concurrency, **not** GoTrue, PostgREST or Storage. PostgREST
  embeds under the new column grants are source-verified (granted columns only) and exercised on production by the administrator
  session; Viewer and Recruiter behaviour is verified by SQL role simulation (the statements PostgREST would run), not by real HTTP
  sessions, because no local Supabase stack, isolated cloud project or production test account is available.
* Viewer and Recruiter UI states were **not browser-tested**. They are type-checked, linted, built and covered by static guards.
* Mock-based pages (Activity, Notifications, Settings notifications) read no database data.

## 20. Production record (2026-12-07)

All times UTC. Supabase project `lumbusvrrdlmfcpmxhye` (PostgreSQL 17.6, Free plan, no backups). Applied through the SQL editor
(role `postgres`), which runs the submitted text as one transaction. No production account was created or changed, no email was sent,
no Website form was submitted, no CV link was followed, and the Website repository was not touched.

**Preflight (read-only) [prod].** Catalog fingerprint (14 categories: grants, column privileges, sequences, function EXECUTE, default
ACLs, policies, views, function definitions, triggers, columns, constraints, indexes, RLS/owners, enums) identical to the local 5B
database and the recorded post-5B fingerprint. Migration history: 29 rows, version list and the 5B `statements` md5 equal to the
repository; 5C absent. One active Super Admin; no Viewer. Ownership: 0 ineligible, Viewer-owned or inactive owners; 0
application/candidate owner conflicts; 0 published jobs without an owner. 5 documents, 5 links, 0 cross-candidate links; bucket
private, 5 objects, 0 orphans, 0 missing. Profile name/avatar violations 0. Per-table content hashes recorded.

**Application first [prod].** Commit `3c4d3c4` pushed to `main`; Vercel build identified by a 5C-only string in the served bundle
(12:36). On the **5B** database, with the existing Super Admin session: every Admin list page, `/settings`, `/jobs/new`, one detail
page per module and all four job editors returned 200 with the correct heading and no error text; the Team list used the 5B fallback
(the only 4xx in the API log for the hour are four `404 rpc/team_directory` at 12:36–12:37, i.e. the designed fallback before the
function existed).

**Dry run [prod].** The migration plus a trailer that computes the post-state and then raises (12:42): self-check passed, catalog
fingerprint equal to the expected 5C fingerprint (computed locally on `cx_5b` + this file), every table's content hash equal to the
preflight, `created_by` non-null 0, one active Super Admin, 5 Viewer views, 15 note policies; the exception rolled everything back and
a fresh fingerprint was again the pre-5C one.

**Apply [prod].** One script (sha256 `54f6cff7cca46bebe04c29f4ce11603a07a51776b9602dc21fd8404f69ba3704`, rehearsed as `postgres` on a
copy of the 5B database first): a pre-guard (history must be exactly the post-5B state), this migration (sha256
`83345f789f7dbb6ed4877986a392e6b42b66864cc7d53fb9b0520525ef91faf8`), the history row
`20261203120000 / staff_security_ownership_and_viewer_privacy` with `statements` = the file text, a post-guard (row md5 =
file md5 `13ce4b4d2950d15f108d83dec91d5047`, 30 rows), and `notify pgrst, 'reload schema'`. Applied 12:45, "Success".

**Verification [prod].**

* Catalog fingerprint: identical to the expected 5C fingerprint in all 14 categories.
* Data: every table's content hash identical to the preflight (candidates compared without the new column); `created_by` non-null 0;
  profile role/status counts unchanged; one active Super Admin. History: 30 rows, 5C row md5 equal to the file.
* Admin, real HTTP with the existing Super Admin session on the **5C** database: the same 17 pages 200 with no error text; Team lists
  4 members with emails through `team_directory()` (the old direct email read would now be denied); the Settings email (from auth
  claims) matches the signed-in member's Team row; the Viewer-only role summary is correctly absent; the authorised document route
  returned `303` to a freshly signed URL for view and download (not followed); unknown and malformed document ids returned 404.
* Website, real HTTP, no submission: home, vacancies (1 published vacancy, equal to `public_jobs` for `anon`), the vacancy page with
  its application form and CV file field, Register Interest, Request Staff, CPC enquiry, Contact, Candidates and Employers: all 200.
* Logs: no Postgres permission error from the Admin app or the Website after the apply (the only ERROR lines are the deliberate
  dry-run/simulation rollbacks and one mistyped verification query); no 4xx/5xx API response after the apply.

**SQL role simulation on production [prod-sim]** (aggregates only, rolled back by a final `raise`; data hash re-checked afterwards):

| Session | profiles | email column | operational tables | notes | documents | Viewer views | team_directory (emails) | team_summary | own role/status/email write | other profile write |
|---|---|---|---|---|---|---|---|---|---|---|
| Super Admin, Active | 4 | denied | all rows | 4 | 5 + 5 links | 0 | 4 (4) | 2 | denied | 0 rows |
| Recruiter, Active | 4 | denied | all non-archived | 1 (manageable only) | 0 (no assignment with a CV) | 0 | 2 (2) | 2 | denied | 0 rows |
| Super Admin, Invited | 0 | denied | 0 | 0 | 0 | 0 | 0 | 0 | denied | 0 rows |
| Manager, Invited | 0 | denied | 0 | 0 | 0 | 0 | 0 | 0 | denied | 0 rows |
| `anon` | denied | — | denied | — | — | denied | denied | — | — | — |

Trusted server path (no session): demoting, disabling and deleting the last active Super Admin were each refused with
`last_super_admin_protected` (23514). No Viewer exists in production, so the Viewer path is covered by the local suite
(`viewer-privacy.test.mjs`) and the same simulation on the local fixture (Viewer: own profile only, every base table 0, views
populated, `team_directory` own row only).

**Concurrent last-Super-Admin protection [local].** Real concurrent sessions on the harness (two demotions, two disablements, a
demotion racing a disablement, two committed deletions): one commits, the other is refused with `last_super_admin_protected`, one
active Super Admin remains; ordinary administration is not blocked. Not repeated on production (it needs two production Super Admins
to race; none is created).

**Not verified on production:** a real signed-in Recruiter, Manager or Viewer session (no production test accounts); Vercel runtime
logs (the project is not visible in the available Vercel scope); concurrency on production.

Outside Git, in `~/complex-recruitment-preflight-phase5c/`: pre- and post-5C fingerprints and content hashes, the pre-change
definitions snapshot, the dry-run and apply scripts. They are evidence, **not** a backup, and must not be replayed.

# Phase 5B — Candidate document access control

Migration: `supabase/migrations/20261202130000_candidate_document_access_control.sql`
Status: **applied to production on 2026-12-03** (Admin build `c7ad643` deployed and verified first, then this migration alone, in one transaction). The record is section 16. Phase 5A is applied to production.

Forward-only, changes no row of data, creates no table, modifies no previously applied migration. It is purely
*restrictive* (for Recruiters, and for assignment integrity) and identical for the admin tier on reads. A `DO $verify$`
self-check at the end rolls back the whole migration unless the end state is exactly the intended one.

Evidence labels: **[source]** read from code/SQL; **[local]** executed on the local PostgreSQL 17 harness (privileges, RLS,
triggers, functions, concurrent sessions: **not** GoTrue, PostgREST or the Storage service); **[browser]** rendered in the in-app
browser with synthetic data; **[prod]** verified on production; **[untested]** not yet tested. Production results are in section 16 and marked **[prod]**.

## 1. Final document permissions matrix

| Principal | Metadata (`candidate_documents`) | Links (`application_documents`) | Private file (Storage) / signed URL |
|---|---|---|---|
| Super Admin, Admin/Manager (active) | every document that has a record, every version, linked or not | all links | every object **that has a valid `candidate_documents` record** (an object with no record is readable by nobody on the staff path) |
| Recruiter, candidate assigned to them | all versions of that candidate, except a version archived on the candidate profile | links to those documents | those files |
| Recruiter, application assigned to them | the **exact** version linked to that application, only if the application belongs to the document's candidate (still readable if archived on the candidate: an application keeps the CV it was submitted with) | that link | that file |
| Recruiter, unassigned or another Recruiter's record | nothing, until they legitimately claim an eligible record (section 5) | nothing | nothing |
| Recruiter, archived candidate/application | nothing through that record | nothing | nothing |
| Viewer | nothing | nothing | nothing; the API answers 403 |
| Invited, Disabled | nothing (not an active profile) | nothing | nothing |
| Anonymous | `42501`, 0 objects | `42501` | 0 objects; cannot call the authorization functions |

[local] every cell, for metadata, links and Storage objects, plus "objects visible == metadata visible" for every principal.

## 2. Candidate identity and ownership findings (preflight)

Reviewed: candidate INSERT/UPDATE policies and grants, `email`/generated `email_normalized` (unique where not null), owner assignment on INSERT and UPDATE, `submit_public_application`, `attach_public_application_cv`, application↔candidate relations, the document functions, the Admin "Add candidate" flow. Synthetic fixtures and the local harness only.

**Is the email-matching risk reproducible? Yes [local].** A Recruiter who pre-registers a candidate with a third party's email (owner = themselves) receives that person's next Website CV, because `submit_public_application` matches an existing candidate by `email_normalized`, attaches the application and CV to it, and the Recruiter owns the candidate (test R1). No other Recruiter gets it (R1), and a Recruiter does not gain the CV of a candidate assigned to someone else just because an email matched (R4).

**Pre-registration is NOT equivalent to claiming, and is an outstanding pre-launch issue (section 17).** It is true that, for the one CV in that example, the Recruiter ends up reading the same file they could read by claiming the unassigned application (test R2). But candidate *ownership* is broader and longer-lived than an application claim: it covers every version of the candidate's documents, every later application and CV the candidate submits, and persists without any visible claim step. It must not be treated as an equivalent, and nothing in Phase 5B makes it safe: 5B only stops the owner being forged to a third party, an ineligible account, or a candidate who already belongs to another Recruiter.

**An email match does not prove identity [local, Website dependency].** An unverified public submitter who supplies an existing candidate's email attaches a new CV to that candidate and supersedes the current one, but never overwrites profile data (name/phone/location are filled only when empty) and never deletes history (test R3). That is a property of the public intake design, independent of staff permissions. **It is reported, not changed**: fixing it needs a Website/intake decision (see section 17). The Website is not modified and no candidate accounts are introduced in Phase 5B.

**Distinguishing legitimate from manipulated.** Registering a real walk-in candidate with their real email (and owning them) is legitimate and cannot be told apart from pre-registration with someone else's email by the database; blocking candidate creation or email-at-creation would break the Admin "Add candidate" flow. What *can* be enforced is that the relationships staff use to reach documents are not forgeable. Findings and the smallest fixes:

| Finding | Before | Now [local] |
|---|---|---|
| A Recruiter could create a candidate/application **owned by someone else** (INSERT had no owner constraint, UPDATE did) | possible | INSERT policy: owner must be null or themselves (admin tier unrestricted) |
| Any caller could assign a record to a **Disabled/Invited** account, stranding it | possible | trigger: assignee must be an active team member, for every caller incl. the service role (unknown ids still hit the foreign key) |
| A Recruiter could **change a candidate's email** (own or any unassigned one) to redirect future submissions | possible; not in the UI | trigger: only administrators/the trusted service role change `email` |
| A Recruiter could **re-point an application** to another candidate | possible | trigger: only administrators change `applications.candidate_id` (and the function still requires application.candidate_id = document.candidate_id as defence in depth) |
| A Recruiter could **claim an application of a candidate assigned to another Recruiter** and read that candidate's newest CV | possible (the 5B report treated it as a normal claim) | trigger: a Recruiter may claim an application only when its candidate is unassigned or already theirs; admins may assign anything |
| A Recruiter can pre-register a candidate with a victim's email | possible | **still possible** (outstanding pre-launch issue, section 17); audit in 5F |
| **Viewer (or any non-assignable role) given as owner** | possible | trigger: assignees must be an **active Super Admin, Admin/Manager or Recruiter** (section 2a) |
| **An application re-pointed to another candidate while a CV is linked to it** | possible for the admin tier (and the old link would then point at an unrelated candidate) | trigger: refused for **every** caller (admin tier and service role included) while any linked CV belongs to the current candidate (section 2b) |

**Phase 5C items brought forward (minimal):** owner-on-INSERT consistency, eligible-assignee enforcement, protection of two identity fields (`candidates.email`, `applications.candidate_id`). **Not brought forward:** restricting direct candidate creation (legitimate Admin flow), `created_by` integrity (neither `candidates` nor `applications` has a `created_by`, or any creation attribution; adding one is a 5C/5F decision), `registration_source` integrity (free text a Recruiter can set at insert).

### 2a. Approved product rules and eligible assignees

* A Recruiter may claim an eligible unassigned application only when its candidate is unassigned or already assigned to that Recruiter.
* Super Admins and Managers may assign an application to another eligible Recruiter; that Recruiter receives access to the **exact CV version linked to that application**, not automatically the candidate's whole document history.
* Only Super Admins and Managers (and the trusted service role) may change a candidate's email. Email changes belong in the Phase 5F audit trail.
* **Eligible assignees of a candidate or application: an Active Super Admin, Admin/Manager or Recruiter.** A Viewer, an Invited or a Disabled account cannot receive a new assignment (`owner_not_eligible`, `23514`, for every caller including the service role; an unknown id still fails on the foreign key). The rule fires only on INSERT or when `owner_id` changes, so legacy rows and unrelated updates are unaffected. The Admin owner selectors on Candidates and Applications list only those roles, from one shared constant (`ASSIGNABLE_ROLES`), which a static guard keeps aligned with the migration. Production has no record owned by a Viewer or inactive account (section 16). The wider assignment audit remains Phase 5C/5F.

### 2b. Application identity and linked CVs

Changing `applications.candidate_id` is refused (`application_has_linked_documents`, `23514`) for **everyone** whenever any CV linked to that application belongs to the application's current candidate, so a link can never end up pointing at an unrelated candidate. Historical links are preserved: nothing is deleted, replaced or silently re-pointed. Administrators who genuinely need to move an application must resolve the link first through a reviewed process (there is no Admin UI for this today). Non-administrators remain unable to re-point an application at all. Tested for super_admin, admin_manager, the service role, and Recruiters [local].

### 2c. `candidates.email_normalized`

It is `GENERATED ALWAYS AS (lower(TRIM(BOTH FROM email))) STORED` with a unique partial index. No role (including the service role) can write it directly (Postgres rejects the statement), so protecting `email` protects it; the Website pipeline normalises identically. Extended regression tests: direct write refused for Recruiter, admin and service role; an email change is refused for a Recruiter and updates `email_normalized` consistently for the admin tier; case/whitespace variants map to one value.

**Behaviour change to be aware of (Admin UI impact):** a Recruiter who selects another person under "Assigned recruiter" in *Add candidate* now gets a clear message instead of success. Everything else the UI does today (availability, own owner changes, notes, status) is unaffected [source+local: the UI updates only `availability`/`owner_id`/`status`].

## 3. Unassigned record claiming, concurrency and release

Operational model preserved: a Recruiter claims an eligible unassigned record by setting themselves as owner; no manager approval. [local]

* A Recruiter cannot take a record assigned to another Recruiter (0 rows updated, never an error that looks like success) nor assign to someone else (`42501`).
* **Concurrent claims** (two real sessions, same unassigned candidate, and the same for an application): exactly one wins; the loser's UPDATE matches 0 rows after the first commits (Postgres re-evaluates the policy predicate on the committed row), so a second claim can never silently steal an assignment; the loser sees no document and no file.
* **Persisted before access:** while the winner's claim is uncommitted, another session of the same user sees nothing; access follows only the *committed* owner. A rolled-back claim and a claim refused by the eligibility rule unlock nothing.
* An administrator's concurrent reassignment serialises cleanly behind a claim and removes the claimant's access. Admin reassignment is intentionally able to override.
* **Release / archive:** a Recruiter clearing their own owner removes the candidate-route (and application-route) access immediately; archiving (administrators only; a Recruiter cannot update an archived row) removes it too.
* **Claim usability** (unchanged, no new UI as instructed): the only mechanism is the *Assigned recruiter* dropdown + Save; no "Assign to me" shortcut (deferred to the role-aware UI phase). The Documents card now says, on an unassigned record, to assign it to yourself under *Assigned recruiter* and save. Failed claims now give specific messages (ineligible application, inactive assignee).
* **Audit (Phase 5F, not built):** claims, releases and reassignments now gate document access and must be audited: actor, record, previous owner, new owner, time; plus candidate creation and email changes. There is currently no `created_by`/change attribution on these tables.

## 4. Shared authorization and its security review

* `staff_can_read_candidate_document(uuid)` and `staff_can_read_candidate_document_object(text)`: `SECURITY DEFINER`, `search_path = ''` with every reference schema-qualified (a caller's `search_path` or temporary tables cannot shadow anything: tested by shadowing `profiles`, `candidates`, `candidate_documents`, `application_documents` with temp tables), `EXECUTE` only for `authenticated` (not `anon`, not `PUBLIC`), owned by `postgres` like the existing helpers (not a client role).
* Identity only from `auth.uid()`; the signature has no identity parameter; no session, a JWT without a subject, or a subject without a profile → `false`. Active profile required.
* Boolean only: for every principal the answer equals "this document is visible to me", so calling it directly reveals nothing the metadata policy would not already show; unknown ids, forbidden ids, `NULL` and malformed names are all `false`, never an error.
* No recursive RLS (definer reads the base tables); a join of all four tables works for an admin in one statement.
* Other buckets: the Storage policy tests `bucket_id = 'candidate-documents'`; an object in another bucket named like a CV is never exposed; names that merely resemble documents (case, trailing segments, `..`, empty) are `false`.
* Archived behaviour: archived candidate/application grant nothing to a Recruiter; a document archived on the candidate profile is hidden from the candidate-assignment route but stays reachable through its exact application link and for administrators (matches the Admin UI, which hides profile-archived documents but keeps an application's linked CV).
* The two trigger functions are definer, empty `search_path`, executable by no client role.

## 5. Orphan Storage objects

The Storage read policy is now `bucket_id = 'candidate-documents' and (storage.foldername(name))[1] = 'candidates' and public.staff_can_read_candidate_document_object(name)` for **everyone**. The administrator exception for objects without a metadata row is gone, and the object function requires the metadata row's `object_path` to equal the canonical `candidates/{candidate_id}/{id}`. An object with no valid record, or with a non-canonical record, is invisible to every staff session (tested for SA, AM, Recruiters, Viewer, Invited, Disabled). The **service role** still sees, inspects and deletes such objects (failed-upload cleanup and `find_orphan_candidate_documents` are unaffected). No existing Storage object is touched. Production orphan objects (if any) therefore become unreachable from the Admin app and must be handled with the service role/dashboard, as before.

## 6. Signed URL security (120 seconds retained)

* Lifetime stays **120 seconds** (`SIGNED_URL_TTL_SECONDS`). [source, guarded by a static test]
* Authorization is checked at issuance: active profile → document-capable role (Viewer 403) → metadata row read **with the caller's session** (so the new RLS applies) → `object_path` must be the canonical path → URL signed with the caller's session (the Storage policy applies again). Invalid UUIDs and unauthorized/unknown ids both return 404. No permanent/public URL is ever created (`getPublicUrl`/batch signing guarded absent). [source]
* A role or ownership change stops **new** URLs at the next request: [local] for the database decision; the HTTP route itself is **[untested]** here.
* **A signed URL that was already issued is a bearer token and may remain usable until it expires, up to 120 seconds after a role or ownership change.** It is **not** revoked by the change. This has not been verified against the real Storage service and must not be described as revoked. After expiry a new URL is required and is re-authorised.

## 7. UI: Candidate and Application Detail

`src/lib/documents/access-state.ts` (pure, unit-tested) mirrors the database rule for **presentation only**; the database remains the boundary and nothing in the UI grants or withholds access. The card distinguishes:

| State | Wording |
|---|---|
| Documents available | the list with View/Download (rows actually returned by the database) |
| No documents uploaded (admin, or the assigned Recruiter) | "No documents on file yet." |
| Access restricted, not claimable (another Recruiter's record) | "No documents are available to you on this record. Documents are visible to the assigned recruiter and administrators." |
| Access restricted, unassigned record | "No documents are available to you on this record. Assign it to yourself under Assigned recruiter and save to see any documents connected to it." |
| No document access (Viewer) | "Documents are not available for your role." (the query is not issued) |

The restricted wording is identical whether or not documents exist and never names a count or file. Version numbers and Current/Superseded standing appear only when the viewer can see every version (admin tier, or the candidate's assigned Recruiter); a limited Recruiter sees the file and its upload/submission date only. The wording is true **before and after** the database migration (the Admin app is deployed first): it never claims that anything is hidden. [browser] all nine states rendered with synthetic data on a temporary page (since removed) using the real component and helpers: no console errors from the page, no document names beyond the synthetic ones. **[untested]** with a real signed-in Recruiter/Viewer on a real database. No UI permission system was added, and the "Assign to me" shortcut was not built.

## 8. Audit logging (Phase 5F recommendations; nothing implemented)

Record: view/download requests and signed-URL issuance (log as "URL issued", not "downloaded"), denied requests, uploads, version changes and supersession (in the Website pipeline / inside `attach_public_application_cv`), claims/releases/reassignments, candidate creation, email changes, role/status changes. Direct Storage API use with a valid user JWT, or a previously issued URL, bypasses the Admin route, so app-level logging cannot be complete; use Supabase Storage/Postgres logs for the remainder and keep staff Storage access SELECT-only. Use the existing `audit_events` table; no competing system. Content hash: add a nullable `content_sha256` computed by the Website before upload, made immutable by the existing guard, for future uploads only (no existing production CV is read or hashed).

## 9. Migration contents

`CREATE OR REPLACE FUNCTION` ×4 (two read functions, two trigger functions), `ALTER POLICY` ×5 (`candidate_documents_select`, `application_documents_select`, the Storage read policy, `candidates_insert`, `applications_insert`), `CREATE TRIGGER` ×2, `REVOKE/GRANT`, the `$verify$` self-check (functions' security attributes and empty `search_path`; privileges; no PUBLIC/anon execute; all three read policies via the shared function and no administrator Storage exception; one policy per document table; insert policies constrain `owner_id`; triggers present and enabled; 5A protections intact). No transaction statements (the runner supplies one). No data change (fingerprints identical pre/post [local]).

## 10. Recovery strategy (revised)

**Principle: never recover by restoring "every Recruiter reads every CV".** That is a known access-control weakness and is never an acceptable default response. The migration is atomic, changes no data, and the Free plan has no backups and no verified recovery for business data or Storage objects (the off-repo schema snapshots capture definitions only), so recovery is by **forward change**.

1. *Application-only problem* (wording, a hidden section): redeploy the previous Admin build. It works with the restrictive database; keep the database as is. Do not revert the database.
2. *A rule is too tight or wrong* (a legitimate Recruiter cannot reach a document): a **targeted forward migration**, tested first on the local harness, that replaces `public.staff_can_read_candidate_document` with the corrected predicate. Default stays deny.
3. *Immediate containment while a fix is prepared* (Recruiters lose document access; administrators keep it; metadata and Storage stay consistent because all three policies call the same functions). Apply with the user's approval, in the SQL editor:

```sql
create or replace function public.staff_can_read_candidate_document(p_document_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.candidate_documents d
    join public.profiles p on p.id = (select auth.uid())
    where d.id = p_document_id
      and p.status = 'active'
      and p.role in ('super_admin', 'admin_manager')
  );
$$;
```

   The object-level function `staff_can_read_candidate_document_object(text)` resolves the object to a document and calls the function above, so Storage follows automatically. Verified on the local harness: administrators keep all documents and objects, Recruiters and Viewers see none. Re-run the post-containment checks after applying it.
4. *An ownership integrity rule blocks a legitimate flow*: fix the trigger function forward. Disabling a trigger only loosens integrity (not document access) and is an explicitly approved, time-boxed stopgap at most: `guard_applications_ownership_identity` off lets a Recruiter claim applications of another Recruiter's candidate again; `guard_candidates_ownership_identity` off permits email changes and ineligible assignees. Never drop the read policies or functions.
5. *A specific record is unsafe*: deny that operation (reassign/archive the record, or the containment function above) rather than widening access.
6. After any forward fix: re-run the local fingerprint comparison, record the production fingerprint before/after, repeat the production verification (section 16).

Why this is safe: the pre-change definitions are saved off-repo as schema snapshots (not backups) so a forward fix can be checked against them; the previous Admin build remains compatible.

## 11. Test results

| Suite | Database | Result |
|---|---|---|
| `tests/db/document-access.test.mjs` (91) | `cx_5bfx` (5A + 5B + 5B fixtures) | 91 / 91 [local] |
| `tests/db/ownership-integrity.test.mjs` (30), incl. Viewer-ineligible assignees, linked-CV re-point refusal for every privileged role, `email_normalized`, real concurrent sessions | `cx_5bfx` | 30 / 30 [local] |
| `tests/db/security-regression.test.mjs` (127), Phase 5A | `cx_after` | 127 / 127 |
| same | `cx_5b` (5A + 5B, base fixtures) | 127 / 127 (Recruiter document counts parametrised) |
| same | `cx_before` | 92 pass / 35 fail (the findings 5A fixes, as before) |
| `npm run test:db` (all three files, serial; with `DB_TEST_OUT` the three no-data-change checks run too) | defaults | **248 / 248** (was 194 at 5B start, 240 at the previous review) |
| `npm test` (unit + static guards) | | **104 / 104** (was 97, then 103) |
| TypeScript, ESLint, `npm run build` | | clean |

`npm run test:db` runs serially (`--test-concurrency=1`) because the concurrency tests commit, then remove, throwaway rows. Fixtures are synthetic (fabricated names/emails, no production data). The local harness is a model of Supabase: it has no GoTrue, PostgREST or Storage service.

## 12. Website compatibility

The Website (not modified) uses the **service role** for applications, CV upload, versioning and linking; the service role bypasses RLS and keeps its privileges. The new triggers also run for it: it only inserts candidates/applications with `owner_id null` and never changes email, owner or `candidate_id`, so they do not fire any rule. [local] the same RPC sequence (new and existing candidate by email, supersession, link preservation, discard compensation) passes. `public_jobs` anon read unchanged. **[untested]** against the real Website and Storage service. Pipeline-created applications are unassigned, so a Recruiter reads the CV only after claiming the application (or the candidate), or after an administrator assigns it.

## 13. Proposed production deployment sequence

1. Approval to commit and push (specific files only, never `git add .`).
2. Read-only pre-checks on production (no changes): count candidates/applications whose `owner_id` points at a non-active profile or a Viewer (they will not be affected, but those records are stranded and administrators should know); count unassigned applications (the claim workload).
3. Record the live catalog fingerprint (same procedure as 5A); note that the Free plan has no backups (the migration is data-neutral and atomic).
4. Deploy the Admin app first (compatible with the old and new database).
5. Apply **only** `20261202130000_candidate_document_access_control.sql` in one transaction (SQL editor); the self-check aborts on any mismatch.
6. Re-fingerprint and diff against local `cx_5b`: expected delta is exactly the four functions, five policy predicates, two triggers.
7. Run the production tests below; watch logs for unexpected `42501` / `23514`.

## 14. Required production tests

* Existing Super Admin session: open a candidate and an application with documents; View/Download mint a redirect (do not follow it for genuine CVs unless the user does).
* With a **test** Recruiter (only with the user's approval; existing accounts must not be modified): own-candidate access; no access to others; claim an unassigned eligible record then access; claim refused on another Recruiter's candidate's application; Viewer → 403; "Add candidate" assigned to someone else gives the clear message.
* Anonymous: private-bucket object request denied; `rpc/staff_can_read_candidate_document` denied.
* Website: a test submission only with the user's approval (it creates real records); otherwise rely on local pipeline tests.
* Measure the signed-URL lifetime and (optionally) behaviour after a role change; do not claim revocation without it.

## 15. Outstanding risks and limitations

* **Candidate identity and ownership (section 17)** is an outstanding pre-launch security/product issue; pre-registration with a third party's email remains possible and is not treated as equivalent to claiming.
* **Mass claiming** of unassigned records by a Recruiter is intentional and unaudited until 5F.
* `registration_source` spoofing at insert is not attributable (no `created_by`). Records already owned by an account that later becomes inactive are not auto-released (none exist today).
* Signed-URL window (≤120 s) and direct Storage use bypassing app logging.
* The harness is a model: no GoTrue/PostgREST/Storage; real HTTP and Storage behaviour and a real signed-in Recruiter/Viewer UI are untested until production.
* A Recruiter who loses access through reassignment can still use a URL issued within the previous 120 s.
* No manual Admin CV upload (not in scope); content hash and audit logging are recommendations only.

## 16. Deployment and application record (2026-12-03)

* **Admin deployed first:** commit `c7ad643` pushed to `main`; Vercel reported "Deployment has completed". Before touching the database, production Admin (old schema, new build) rendered Dashboard, Jobs, Candidates, Applications, Staff Requests, Enquiries, Team, Settings, Activity and Notifications with no error, and a Super Admin saw the full documents list [prod].
* **Preflight (read-only, nothing changed):** production schema identical in all 14 catalog categories to the post-5A baseline; migration history 28 rows, names and order identical to the repository; 8 candidates (all unassigned) and 9 applications (8 unassigned), none owned by a Viewer or an inactive account; 5 documents (4 current, 1 superseded), 5 links, 0 cross-candidate links, 5 Storage objects with 0 orphans, 0 documents without an object, 0 inconsistent paths; `email_normalized` consistent for every candidate. Pre-change definitions, policies, grants and the fingerprint were saved **outside Git** (`~/complex-recruitment-preflight-phase5b/`); these are schema snapshots, **not** business-data or Storage backups.
* **Dry run:** the exact migration (sha256 `19e92ddb1de56cf119cccc307e3a27ac53921b8d4ebbf5e2fc742d8f0699e028`, verified in the browser against the committed file) followed by a block that raised an exception, so the whole run rolled back. The self-check passed inside it; 4 functions, 2 triggers, 3 read policies; a Super Admin saw 5 documents / 5 links / 5 objects and the Recruiter saw 0 / 0 / 0. A follow-up query confirmed nothing persisted.
* **Applied:** only `20261202130000_candidate_document_access_control.sql`, in one transaction through the SQL editor, with its `supabase_migrations.schema_migrations` row (version `20261202130000`, name `candidate_document_access_control`, `statements` = the migration text; the 5A row has an empty `statements` array). No `db push`. The `$verify$` self-check passed.
* **Live verification [prod]:** all 14 catalog categories identical to the tested local `cx_5b` fingerprint (D 48 -> 60, H 16 -> 20, I 18 -> 20, F changed, the other eleven unchanged); history 29 rows; Super Admin 5/5/5 and `staff_can_read_candidate_document` true; Recruiter 0/0/0 and false (nothing assigned yet); anonymous: `42501` on the table, on both functions, and 0 Storage objects; 8 candidates / 9 applications / 5 documents / 5 links / 5 objects unchanged, links intact, 0 orphans, no row updated since September; the Admin document route still redirects (signed URL minted, **not followed**, no CV opened) and an unknown id is 404; every Admin page and every candidate and application detail page rendered after the change; Postgres logs for the period contain only the migration and verification statements.
* **Not exercised on production:** a real signed-in Recruiter or Viewer (no production test accounts were created or modified), real PostgREST/Storage HTTP calls with a Recruiter JWT, a Website submission (it would create real records and emails), and signed-URL lifetime/revocation. These remain **[untested]** and need approved test accounts.

## 17. Outstanding pre-launch issue: public applicant identity and candidate ownership (separate task)

Not fixed in Phase 5B; the Website is not modified and no candidate accounts are introduced. Pre-registration of a candidate with someone else's email must **not** be treated as equivalent to claiming a record: candidate ownership grants access to the whole document history and to future submissions, for longer. A separate task must investigate:

1. verification of public applicants' email addresses before a submission is trusted;
2. safe matching of a public application to an existing candidate (today: automatic, by normalised email, with no verification), including not auto-attaching to a candidate who is already assigned;
3. provenance of manually created candidates (no `created_by`, `registration_source` is free text);
4. preventing inappropriate ownership, and how an owner gets assigned to a pre-registered candidate;
5. unverified CV supersession (an unverified submission can become the candidate's current CV; history is preserved);
6. legitimate repeat applications by the same person.

Reproduction tests R1-R4 in `tests/db/ownership-integrity.test.mjs` document today's behaviour.

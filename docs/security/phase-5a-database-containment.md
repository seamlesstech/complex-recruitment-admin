# Phase 5A — Database security containment

Migration: `supabase/migrations/20261202100000_database_security_containment.sql`
Status: **applied to production on 2026-12-02** (project `lumbusvrrdlmfcpmxhye`), after the application change (commit `8d5a1f1`) was deployed. See "Production record" below.

Forward-only. Changes no row of data, creates no table, modifies no previously applied migration.
It only removes access that was never intended, re-grants the exact minimum each flow needs, and
adds integrity guards. A self-check (`DO $verify$`) at the end raises and rolls back the whole
migration if the resulting privileges are not exactly those intended.

## What it fixes

| Finding | Problem | Fix |
|---|---|---|
| F-1 | `effective_notification_preferences` ran as its owner (bypassing RLS) and `anon` could `SELECT` it: every staff profile id plus preferences, with only the public anon key. | `security_invoker = true`, filtered to `auth.uid()`, `SELECT` for `authenticated` only. Column list unchanged. |
| F-3 | Supabase default privileges had granted `ALL` (including `DELETE`, `TRUNCATE`, `TRIGGER`, `REFERENCES`) on every `public` table, view and sequence to `anon` and `authenticated`, overriding the narrow grants in the original migrations. RLS was the only barrier. New objects inherited the same. | `REVOKE ALL` then explicit minimum grants; default privileges for `postgres` in `public` no longer grant to `anon`/`authenticated`; unnecessary `EXECUTE` revoked. |
| F-2 | Any staff session could upload or overwrite objects in the private CV bucket, rewrite `candidate_documents`, and link any document to any application. | Staff write policies and grants removed (read kept); guard triggers make historical CV records immutable and reject cross-candidate links, even for privileged roles. |
| F-9 | `updateCandidateAvailabilityAndOwner` reported success when RLS filtered the update to zero rows. | Application fix, see below. |

`public_jobs` is deliberately unchanged in behaviour: `anon` keeps `SELECT` on it, and nothing else.

## Who needs what (verified against both repositories)

| Flow | Role / credential | Needs |
|---|---|---|
| Website vacancy listing | `anon` key | `SELECT` on `public_jobs` |
| Website applications, CV upload, versioning, Register Interest, staff requests, general enquiries, CPC training, rate limiting, orphan sweep | service role (server only) | unchanged: bypasses RLS and keeps all grants |
| Admin reads and writes | `authenticated` under the caller's own session and RLS | the grants below |
| Invitations, password setup / recovery, role assignment, activation | service role + Supabase Auth | unchanged |
| CV viewing / download | `authenticated` signed-URL generation | `SELECT` on `storage.objects` (policy kept) and on `candidate_documents` |

## Grant matrix, before and after (generated from the local replica, `matrix_before/after.tsv`)

### Tables and views (S=SELECT I=INSERT U=UPDATE D=DELETE X=TRUNCATE R=REFERENCES T=TRIGGER)

| Relation | anon before | anon after | authenticated before | authenticated after |
|---|---|---|---|---|
| `activity_events` | DIRSTXU | — | DIRSTXU | S |
| `application_documents` | DIRSTXU | — | DIRSTXU | S |
| `application_notes` | DIRSTXU | — | DIRSTXU | ISU |
| `applications` | DIRSTXU | — | DIRSTXU | ISU |
| `audit_events` | DIRSTXU | — | DIRSTXU | S |
| `candidate_documents` | DIRSTXU | — | DIRSTXU | S |
| `candidate_notes` | DIRSTXU | — | DIRSTXU | ISU |
| `candidates` | DIRSTXU | — | DIRSTXU | ISU |
| `document_types` | DIRSTXU | — | DIRSTXU | S |
| `effective_notification_preferences` | DIRSTXU | — | DIRSTXU | S |
| `employer_contacts` | DIRSTXU | — | DIRSTXU | ISU |
| `employers` | DIRSTXU | — | DIRSTXU | ISU |
| `enquiries` | DIRSTXU | — | DIRSTXU | ISU |
| `enquiry_notes` | DIRSTXU | — | DIRSTXU | ISU |
| `intake_rate_limit_buckets` | — | — | — | — |
| `job_notes` | DIRSTXU | — | DIRSTXU | ISU |
| `jobs` | DIRSTXU | — | DIRSTXU | ISU |
| `notification_event_types` | DIRSTXU | — | DIRSTXU | S |
| `notification_preferences` | DIRSTXU | — | DIRSTXU | DISU |
| `notifications` | DIRSTXU | — | DIRSTXU | S |
| `profiles` | DIRSTXU | — | DIRSTXU | SU |
| `public_jobs` | DIRSTXU | S | DIRSTXU | S |
| `sectors` | DIRSTXU | — | DIRSTXU | S |
| `staff_request_notes` | DIRSTXU | — | DIRSTXU | ISU |
| `staff_requests` | DIRSTXU | — | DIRSTXU | ISU |

### Column-level (authenticated, UPDATE)

- before: `created_at`, `entity_id`, `entity_reference`, `entity_type`, `id`, `message`, `read_at`, `recipient_id`, `title`, `type`
- after: `read_at`

### Sequences (authenticated)

| Sequence | before | after |
|---|---|---|
| `activity_events_id_seq` | USAGE+SELECT+UPDATE | — |
| `applications_reference_seq` | USAGE+SELECT+UPDATE | USAGE |
| `audit_events_id_seq` | USAGE+SELECT+UPDATE | — |
| `candidates_reference_seq` | USAGE+SELECT+UPDATE | USAGE |
| `enquiries_reference_seq` | USAGE+SELECT+UPDATE | USAGE |
| `jobs_reference_seq` | USAGE+SELECT+UPDATE | USAGE |
| `staff_requests_reference_seq` | USAGE+SELECT+UPDATE | USAGE |

### Functions (EXECUTE)

| Function | anon before | anon after | authenticated before | authenticated after | service_role after |
|---|---|---|---|---|---|
| `attach_public_application_cv` | — | — | — | — | EXECUTE |
| `check_public_intake_rate_limit` | — | — | — | — | EXECUTE |
| `convert_enquiry` | EXECUTE | — | EXECUTE | — | EXECUTE |
| `current_profile_id` | EXECUTE | — | EXECUTE | EXECUTE | EXECUTE |
| `current_profile_role` | EXECUTE | — | EXECUTE | EXECUTE | EXECUTE |
| `discard_public_application` | — | — | — | — | EXECUTE |
| `find_orphan_candidate_documents` | — | — | — | — | EXECUTE |
| `handle_new_user` | EXECUTE | — | EXECUTE | — | EXECUTE |
| `is_active_profile` | EXECUTE | — | EXECUTE | EXECUTE | EXECUTE |
| `is_admin_tier` | EXECUTE | — | EXECUTE | EXECUTE | EXECUTE |
| `protect_profile_privileged_fields` | EXECUTE | — | EXECUTE | — | EXECUTE |
| `set_reference` | EXECUTE | — | EXECUTE | — | EXECUTE |
| `set_updated_at` | EXECUTE | — | EXECUTE | — | EXECUTE |
| `submit_public_application` | — | — | — | — | EXECUTE |

### Default privileges (role `postgres`, schema `public`)

| Object | Before | After |
|---|---|---|
| tables | `anon`, `authenticated`, `service_role`, `postgres`: all | `service_role`, `postgres` |
| sequences | `anon`, `authenticated`, `service_role`, `postgres`: all | `service_role`, `postgres` |
| functions | `anon`, `authenticated`, `service_role`, `postgres` | `service_role`, `postgres` |
| global function default | `PUBLIC` EXECUTE (PostgreSQL default) | `postgres` only (`PUBLIC` revoked) |
| `storage` schema defaults | unchanged | unchanged (provider-managed) |

Defaults owned by `supabase_admin` are platform-managed and cannot be altered from a migration. Nothing in this project creates objects as `supabase_admin`.
Every future table the Admin app must read needs an explicit `GRANT` in its own migration, next to its RLS policies.

### Unchanged on purpose

`service_role` privileges; Auth and Storage provider ACLs; `storage` schema grants; RLS on every table; the five public-intake functions (already service-role only); the private bucket.
Policy count 57 to 52: only the five dropped write policies (`candidate_documents` insert/update, `application_documents` insert, two staff write policies on `storage.objects`).
Extension functions (`pg_trgm`, `pgcrypto`) are left alone.

## CV integrity (F-2)

- Staff keep read and signed-URL access (SELECT policies kept). They lose Storage `INSERT`/`UPDATE` and all writes to document metadata and links.
- `guard_candidate_document_history()` (BEFORE UPDATE): `id`, `candidate_id`, `document_type_id`, `original_filename`, `mime_type`, `size_bytes`, `object_path`, `uploaded_at`, `uploaded_by` are immutable; a superseded CV cannot become current again or be re-pointed. Still allowed: `is_current` flip, setting `superseded_by_id`, the FK `ON DELETE SET NULL`, expiry and `archived_at`.
- `guard_application_document_link()`: the document's candidate must equal the application's candidate (error 23514); an existing link can never be moved.
- The guards also bind privileged roles, so a future bug cannot corrupt history. They never block cascade deletes.
- No file, record or link is deleted, replaced or migrated. Ownership-based CV read scoping is **Phase 5B**, not done here.

## Application changes (F-9)

- `src/lib/candidates/update-result.ts` (pure): input validation and `interpretCandidateUpdate`.
- `src/lib/candidates/queries.ts`: update asks for the row back (`.select("id")`) and reports success only when exactly one row was updated; logs the error code only.
- `src/lib/candidates/actions.ts`: validates ids and availability at the boundary.
- `src/lib/team/actions.ts`: the invitation's role assignment now also verifies one row was updated.

## Migration history reconciliation (verified read-only against production, 2026-12-02)

- Repository: 27 migration files before this one. Production `supabase_migrations.schema_migrations`: the same 27 versions and names. The "not yet applied" wording in three earlier commit messages (sector alignment, Drinks Logistics, `cpc_training`) was written at commit time and is stale: the live schema contains the six sectors with aligned names, and `enquiry_type` includes `cpc_training`.
- A fingerprint of the live public schema (grants, column privileges, sequence privileges, function execute privileges, default privileges, all 57 policies, views, 14 function definitions, 16 triggers, 254 columns, 91 constraints, 100 indexes, RLS flags and owners, enums) is identical, category by category, to a database built from the 27 repository migrations. So repository, recorded history and live schema agree, and the local test replica is faithful to production's public schema.
- This migration depends only on objects created by those 27 migrations (every table, view, sequence, function and policy it names). Only this one file is pending. Do not run `db push`.

## Recovery capabilities (Free plan)

- The project is on the **Free plan: no scheduled backups and no point-in-time recovery** (Dashboard, Database, Backups). There is no platform restore point.
- The migration changes no row of data and runs as one atomic transaction, so a failure leaves production unchanged. That atomicity, not a backup, is the safety mechanism.
- Preserved outside Git (`~/complex-recruitment-preflight-phase5a/`, mode 700; never commit): the live catalog fingerprint, migration history, provider ACLs and default privileges, row-count and md5 integrity baseline, an exact pre-state schema script with grants and policies (from the replica proven identical to live), and the exact definitions of the policies this migration drops.
- To recover the pre-migration state exactly, replay the grants and policies from those files for the specific objects affected. That would deliberately reopen the vulnerabilities, so only do it with a decision to; the forward-fix route below is the normal one.
- Data restore is impossible on this plan. If row-level safety matters before a future change that does touch data, upgrade the plan or take a manual logical dump first.

## Deployment sequence (needs explicit approval at each production step)

1. Deploy the application change first (compatible with both database states). Confirm the Vercel deployment is healthy.
2. Run the migration inside a transaction you roll back, to confirm that the transactional self-check passes against production. The file contains no `COMMIT` or `BEGIN`, so wrapping it in `begin; ... rollback;` is safe.
3. Apply the migration atomically (SQL editor; one script). Do not apply anything else.
4. Record the version: `insert into supabase_migrations.schema_migrations (version, name) values ('20261202100000','database_security_containment');` (match the table's columns first).
5. Verify with the non-destructive checks (anon denied on the preferences view, candidates, documents and Storage; `public_jobs` still served; grants, defaults and policies as intended; counts and fingerprints reconcile).
6. Watch logs for `42501`; there is no continuous monitoring unless one is set up.

## Rollback (never restores the vulnerabilities)

The migration changes no data, so there is nothing to restore. If a legitimate flow is found to be broken, **fix forward with a targeted grant**, never `GRANT ALL` and never re-granting `anon`:

```sql
-- example: a legitimate Admin read of a table was missed
grant select on public.<table> to authenticated;
-- example: an RLS helper that a new policy needs
grant execute on function public.<fn>() to authenticated;
```

- Do **not** restore: the `anon` grant on the preferences view, the staff Storage `INSERT`/`UPDATE` policies, `UPDATE` on documents, `TRUNCATE`/`TRIGGER`/`REFERENCES`/`DELETE` to clients, or the broad default privileges.
- The guard triggers can be disabled individually (`alter table ... disable trigger ...`) in an emergency, but they only block corruption, so there should be no reason to.
- The application change is independently revertible with `git revert`; the older code just reports success on zero rows again (the F-9 defect).

## Residual risks (out of scope for 5A)

- Recruiters can still read all candidate CVs and document metadata (ownership scoping is 5B).
- `profiles` UPDATE is still table-wide for `authenticated`, narrowed only by RLS plus the `protect_profiles_privileged_fields` trigger (column narrowing is a later phase).
- Recruiters can still publish jobs and Viewer behaviour is unchanged (explicitly excluded).
- `supabase_admin`-owned default privileges cannot be changed from a migration; objects created in the dashboard Table Editor run as `postgres` and are covered.
- The global `postgres` default that removes `PUBLIC` EXECUTE on new functions also applies to functions a future `create extension` run as `postgres` creates. If one is enabled later and its functions turn out to be uncallable, grant `EXECUTE` on that extension's functions deliberately.
- `anon` and `authenticated` hold table-level privileges on `storage.objects` and `storage.buckets` (Supabase-managed, left alone). RLS on those tables is the barrier: no policy applies to `anon`, and after this migration the only `authenticated` policy on `storage.objects` is the read policy.
- Local verification models Supabase; it does not run GoTrue, PostgREST or the Storage API. See `supabase/tests/local/README.md`.

## Production record (2026-12-02)

- Application change: commit `8d5a1f1`; GitHub reports the Vercel deployment completed. Deployed before the migration.
- Migration applied alone, atomically, through the Supabase SQL editor (as `postgres`), after a rolled-back dry run (`begin; <file>; rollback;`) that passed the self-check and left the catalog fingerprint unchanged. The editor ran the file's exact bytes (SHA-256 `d41818ed...6597a996`). The self-check passed; the version `20261202100000` was then recorded in `supabase_migrations.schema_migrations` (28 rows; `statements` left null).
- Verification: the live public-schema catalog fingerprint now equals that of the locally tested end state in all 14 categories; every table row-count/md5, the Storage object list, Auth user count, provider ACLs and role flags are identical before and after; the only default-privilege difference is the intended one.
- Live anonymous probes (publishable key, count/status only): `public_jobs` 200 (1 vacancy); the preferences view, every internal table, the RLS helper RPC: 401/`42501`; `convert_enquiry` and the rate-limit RPC not visible; Storage list of the private bucket returns 0 of 5 objects; bucket not public.

### Controlled write tests (prepared; NOT yet run, each needs approval and synthetic data)

1. Authorised candidate save: create a synthetic candidate as a Recruiter, change availability and owner; expect success and the new value in the database.
2. Denied candidate save: as a Viewer (or a Recruiter on someone else's candidate) change availability; expect a failure message and an unchanged value, never "saved".
3. Staff CV overwrite refusal: with a staff session, attempt a Storage upload to, and an update of, an existing synthetic CV path; expect refusal; the object and record are unchanged.
4. Authorised CV download: the synthetic CV's `/api/documents/{id}` returns a signed URL that serves the synthetic file.
5. Public CV upload and versioning: two Website applications by the same synthetic applicant with different synthetic PDFs; expect the first CV superseded, the new one current, and each application linked to its own CV.
6. Invitation role assignment: invite a synthetic test mailbox the owner controls; expect the profile to receive the requested role (the action now fails loudly if it does not).
Clean up synthetic rows afterwards as `postgres` (no staff session can delete them).

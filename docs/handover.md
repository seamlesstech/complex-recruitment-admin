# Complex Recruitment Admin: project handover

Last updated: **2026-12-08**, after the Phase 5D production deployment.

**Status: Admin development is paused** while the main Website is polished and deployed for client review. Phase 5E has **not**
started. No Admin application changes are in progress.

## 1. Systems

| System | Where | Notes |
|---|---|---|
| Admin app (this repo) | `https://complex-recruitment-admin.vercel.app` | Next.js 16.3.5 (App Router; read `node_modules/next/dist/docs/` before changing code, see `AGENTS.md`). Vercel builds `main` automatically on push. |
| Website | `https://complex-recruitment-website-sage.vercel.app` (domain `complexrecruitment.co.uk`) | Separate repo, `complex-recruitment-website`. Public forms write through trusted service-role server paths. Not modified by the Admin phases. |
| Database, Auth, Storage | Supabase project `lumbusvrrdlmfcpmxhye` (PostgreSQL 17.6) | **Free plan: no backups, no point-in-time recovery.** Shared by Admin and Website. |

**Local development connects to production.** `.env.local` points at the production Supabase project. Anything saved from
`npm run dev` (records, ownership, notes, profile, preferences) is a real production write. There is no separate staging project.

## 2. Production baseline (2026-12-08)

| Item | Value |
|---|---|
| Admin application commit | `175d343` "Implement role-aware admin workflows and remove mock functionality" (Phase 5D) |
| Database | 30 migrations, the Phase 5C state (`20261203120000_staff_security_ownership_and_viewer_privacy` is the latest). Phase 5D added none. |
| Website | `main` at `746b65b` (in sync with `origin/main`; its deployment was not re-checked during Phase 5D) |
| Staff accounts | 4 profiles; one active Super Admin. No production Recruiter, Manager or Viewer test accounts exist. |
| Documents | 5 candidate documents in the private bucket at the Phase 5C preflight |

Verification evidence for each phase is in `docs/security/`. Off-repo preflight snapshots are in `~/complex-recruitment-preflight-phase5{a,b,c}/`.
They are reference evidence, not backups, and must never be replayed.

## 3. Completed phases

| Phase | Admin commit | Record | Summary |
|---|---|---|---|
| Foundation | commits before `a48e185` | — | Supabase schema, the five operational modules connected, public application intake hardened |
| Auth hardening | `a48e185` | `docs/authentication.md` | Staff authentication and invitation recovery |
| 5A | `8d5a1f1` | `phase-5a-database-containment.md` | Database privileges restricted; candidate document integrity |
| 5B | `c7ad643` | `phase-5b-document-access.md` | CV access by assignment; ownership integrity |
| 5C | `3c4d3c4` | `phase-5c-role-ownership-hardening.md` | Staff profile hardening, record ownership rules, Viewer privacy (safe `viewer_*` projections), `team_directory()` |
| 5D | `175d343` | `phase-5d-role-aware-admin.md` | Role-aware interface, Recruiter claim-first, Viewer read-only lists, dashboard work panel, ownership freshness, all mock functionality removed |

## 4. Outstanding launch blockers

These must be resolved, or explicitly accepted by the client, before real staff and candidates use the system.

1. **Production sample and test data clean-up** (see section 5). The production database contains test and possibly sample
   records that would be visible to staff and counted on the dashboard.
2. **Public applicant identity and candidate ownership** (`phase-5b-document-access.md`, section 17). Public applications are
   matched to existing candidates by unverified email. A candidate pre-registered with someone else's email can receive their CVs.
   Needs email verification or safe matching, and a decision on how pre-registered candidates get owners.
3. **No backups.** The Supabase Free plan has no scheduled backups or point-in-time recovery. Decide on a paid plan or a backup
   procedure before live data accumulates.
4. **Real role verification.** Recruiter, Manager and Viewer experiences have been verified only by automated tests and local
   rendering. Before onboarding staff, sign in with each real role once and repeat the Phase 5D read-only checks.
5. **Workload transfer and offboarding (Phase 5E).** Records owned by a disabled or demoted staff member stay with them. Nothing
   reassigns them, by design. This is needed before any staff member leaves or changes role.

Known gaps that are **not** blockers but should be agreed with the client:

* **Activity history and notifications are not implemented.** The interface says so honestly. Real audit and activity writers are
  Phase 5F and must be trusted `SECURITY DEFINER` functions.
* **No trusted workflow for enquiry conversion** exists yet (Phase 5C product decision).
* **No live updates.** Pages catch up with other people's changes on tab focus (at most every 15 s) or after a refused action.
* **Mass claiming of unassigned records** by Recruiters is intentional and unaudited until 5F.

## 5. Pre-launch clean-up task: sample and test data in production

**Do not modify or delete anything without an explicit decision.** The project has no backups, and some rows have CVs and document
history attached. Records were left untouched during Phase 5D.

Observed (read-only) during the Phase 5D verification on 2026-12-08:

* **Records that look like old sample data.** They match names in the removed mock files: client **"Metro Distribution Ltd"**, enquiry
  **ENQ-0002** (contact "Rachel Evans", company Metro Distribution). They are real database rows read through ordinary queries.
  Whether they are client data or leftover samples has not been established.
* **Test records:**
  * jobs "Test Job" (JOB-0004, client "Test Employer") and "CV Versioning E2E Test Vacancy (do not apply)";
  * applications from "Taylor Brooks (Production Smoke Test)", "Robin Hale (Traversal E2E Test)", "Jamie Okoro (No-CV E2E Test)",
    "Human Turnstile Test", and one test submission under a staff member's own name. The linked candidates and CV documents are
    probably test data too.
* **Current totals:** 4 jobs, 8 candidates, 9 applications, 2 staff requests, 11 enquiries.

Suggested procedure for when Admin work resumes:

1. Take a read-only inventory of every table: jobs, employers/clients, candidates, applications, documents and links, Storage
   objects, staff requests, enquiries, notes. Classify each row as genuine, test or sample, with the client.
2. Prefer **archiving** (the application's `archived_at`) over deletion where the data model supports it.
3. For anything to be deleted, write one reviewed, transactional script that also removes the matching Storage objects. Capture
   before and after counts and content hashes, as in the 5A–5C preflights.
4. Re-check dashboard counts and the Website's public vacancy list afterwards.

## 6. Phase 5E: intended scope (proposed, not started)

From the approved Phase 5C product decisions: **workload transfer and offboarding.** Proposed scope, to be confirmed before work
starts:

* Let administrators see open work owned by staff who are no longer eligible (Disabled, Invited, demoted to Viewer).
* Let administrators transfer that work, in bulk, to an eligible assignee, through a trusted server path that respects the existing
  ownership rules and the Phase 5B CV access model (a transfer changes who can read CVs).
* Add an offboarding flow when disabling or demoting a staff member: show their open work and prompt for transfer. Nothing is
  reassigned automatically.
* Database tests for every transfer path, in the style of `tests/db/`. Follow the same preflight, dry-run, apply and verification
  discipline as 5A–5C if a migration is needed.

Out of scope for 5E: audit and activity recording (5F), notification delivery, candidate identity (blocker 2).

## 7. Working on this repo

* `npm run dev`: local server on port 3000 (`npm run dev -- -p 3100` to match `.claude/launch.json`). **This connects to production**
  (section 1).
* `npm test`: application tests (Node test runner, `tests/*.test.mjs`).
* `npm run test:db`: database suite against a local PostgreSQL 17 harness (`PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH`). Four
  migration-rehearsal checks skip unless a pre-migration snapshot is provided.
* `npx tsc --noEmit`, `npm run lint`, `npm run build` before any commit.
* Conventions:
  * Stage files explicitly (never `git add .`).
  * Never read or print `.env.local`; never log tokens or signed links.
  * The database and server are authoritative; client permissions are presentation only.
  * Never loosen RLS, grants or Viewer privacy.
  * Use synthetic data in screenshots.
  * Do not create production test accounts or records.
* **Deploying:** push to `main`. Database migrations are applied separately and manually through the Supabase SQL editor, following
  the procedure in the phase records: app first, migration second.
* **Rollback:** see "Recovery procedure" in each phase record. For 5D, Vercel Instant Rollback, or `git revert 175d343`, needs no
  database action. Never run a build older than 5C (`3c4d3c4`) against the current database.

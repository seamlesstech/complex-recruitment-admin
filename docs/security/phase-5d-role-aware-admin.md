# Phase 5D: role-aware admin interface and removal of mock functionality

Status: **deployed to production on 2026-12-08** (Admin commit `175d34322e1a6c039255ff3f2e66b9d26f3df73d`). Application only:
**no database migration, no schema change, no dependency change.** Production database unchanged at the Phase 5C state
(30 migrations). Before this phase production ran Admin `3c4d3c4` (docs `29530b4`).

## 1. What changed

* **Role-aware interface.** Presentation-only permissions (`src/lib/permissions/staff.ts`) decide which controls each role sees. The
  database (RLS, grants, triggers) and the server actions stay authoritative; nothing on the client grants access.
* **Recruiter claim-first.** An unassigned record a Recruiter may take opens read-only behind an "Assign to me" banner
  (`ClaimBanner`) in all five modules. Editing and Save appear only after the server confirms the claim and the page is re-read. Notes
  stay readable and addable as the database allows. This is an interface workflow only: the database rule is unchanged (a test
  asserts it). Managers and Super Admins keep the owner select and full editing.
* **Ownership freshness.** Claim, release and save refresh server data on success and on failure. Detail views are keyed on the
  persisted owner, so an ownership change remounts them and discards client state (notes, CV metadata, edit controls). Pages re-read on
  tab focus or visibility (throttled to 15 s) and after any refused save, note or ownership action. Documents are re-authorised on
  every View/Download by `/api/documents/{id}`. Nothing is unlocked optimistically.
* **Viewer lists.**
  * Rows have no links, chevrons, action menus, hover or pointer.
  * The owner filter offers All records / Assigned / Unassigned. It works over the rows already loaded from the `viewer_*`
    projections, with no query against the underlying operational tables, and Viewer pages no longer load the staff list.
  * Page descriptions are read-only wording for Viewers.
  * Direct detail URLs still render `RestrictedDetail` on the server.
* **Dashboard.** The "Your work" (Recruiter) or "Work allocation" (administrator) panel has three columns:
  * **Assigned to you:** personal workload.
  * **Unassigned:** organisation-wide.
  * **All open:** organisation-wide.

  Each row states what "open" means, and candidates are described as having no closed status. A database test proves a Recruiter's
  "All open" equals an administrator's.
* **Mock functionality removed.**
  * `src/lib/mock/` is deleted.
  * Activity and Notifications show honest "not switched on yet" states instead of fabricated entries.
  * Settings notification preferences persist the user's own rows in `notification_preferences`, which already existed in production.

## 2. Pre-deployment gates (2026-12-08, on the committed tree)

| Gate | Result |
|---|---|
| Application tests (`npm test`) | 152/152 pass |
| Database suite (`npm run test:db`, local PostgreSQL 17) | 456 tests: 452 pass, 0 fail, 4 skipped (the documented migration-rehearsal checks that need a pre-migration snapshot) |
| TypeScript (`tsc --noEmit`), ESLint | clean |
| Production build (`next build`) | succeeds |
| `lib/mock` imports in `src` | 0 (directory deleted) |
| Temporary preview routes / auth bypass | none; `proxy.ts` identical to the previous commit |
| `package.json`, lockfile, `supabase/` | unchanged; 30 migrations |
| Staging | 148 paths staged explicitly (all under `src/` and `tests/`); no `git add .` |

## 3. Deployment record (all times UTC)

* 10:17:23: commit `175d343` "Implement role-aware admin workflows and remove mock functionality".
* 10:17:30: production `/login` chunk fingerprint recorded (pre-5D build).
* ~10:17:40: pushed `29530b4..175d343` to `origin/main`; Vercel builds `main` automatically.
* 10:18:17: production served a new build (chunk fingerprint changed). It was confirmed as the 5D build by the 5D-only dashboard
  panel ("Work allocation" with an "All open" column) on `https://complex-recruitment-admin.vercel.app/`.

## 4. Production verification (2026-12-08, ~10:19–10:27 UTC)

All checks used the existing Super Admin session in the built-in browser, read-only. GET requests and in-page navigation only. No
record, profile, preference or document was changed. No CV was opened. No account was created. No email was sent.

| Area | Result |
|---|---|
| All 11 list and top-level pages (`/`, `/jobs`, `/jobs/new`, `/applications`, `/candidates`, `/staff-requests`, `/enquiries`, `/activity`, `/notifications`, `/team`, `/settings`) | 200, correct heading, no error text. Administrators see the unchanged operational descriptions. |
| Detail pages (one each: application, candidate, staff request, enquiry) and four job editors | 200, administrator owner select present, no claim banner (correct for a Super Admin), Save present in the editors, no error text |
| Dashboard counts vs list pages | Jobs 1/1, Candidates 8/8, Applications 9/9 (none placed, rejected or withdrawn), Staff requests 2/2, Enquiries 10 = 11 − 1 converted; cards (1 open job, 8 new applications, 1 new staff request, 8 candidates) match the list summaries |
| Team | 4 members with emails (via `team_directory()`), Invite available |
| Settings | Profile (name editable; email, role and status read-only) and Notification preferences: 6 events × in-app/email = 12 switches, with the "nothing is sent at the moment" notice. Nothing saved. |
| Activity | Honest "Activity history isn’t being recorded yet" state; no fabricated entries |
| Notifications page and top-bar menu | Honest "Notifications aren’t switched on yet" state; no unread badge; no fabricated entries |
| Removed mock content | None of the removed mock-only names or messages appear on Activity, Notifications, Settings, Team or Candidates. See section 5 for names that exist as real rows. |
| Authorised document URLs | `/api/documents/{id}?mode=view` and `?mode=download` each answered with a redirect (the route only issues `303` to a freshly signed URL), not followed; unknown and malformed ids returned 404 |
| Themes | Light and dark render correctly (dashboard and Jobs); the stored theme was left unchanged (dark) |
| Browser | Every document and RSC request 200. The only console errors are the two deliberate 404 probes; `ERR_ABORTED` entries are cancelled prefetches. |
| Supabase API (edge) logs, last hour (09:27–10:26), which covers the deploy and the verification | 0 responses with 4xx and 0 with 5xx (the success filter returned rows as a control) |
| Supabase Postgres logs, last hour | 0 ERROR, FATAL or PANIC events |

## 5. Remaining limitations

* **No real Recruiter, Manager or Viewer session on production.** No such production accounts exist and none were created.
  Claim-first and Viewer list behaviour are covered by app tests, the database suite and local rendering only.
* **No end-to-end authenticated tests.** Screenshots of the Recruiter and Viewer experiences were rendered locally with synthetic data.
* **Vercel runtime logs not inspected.** The project is not visible in the available Vercel scope. Supabase API and Postgres logs
  were checked instead.
* **No live updates.** If another person changes ownership while a record stays open and focused, the page catches up on the next
  focus or visibility change (at most every 15 s), or on the next refused action. Real-time subscriptions were not added.
* **Jobs list rows** still have hover styling without a row click for operational roles. This predates 5D.
* **Production data that looks like old sample data.** Production contains rows whose names match the removed mock data, for example
  client "Metro Distribution Ltd" and enquiry ENQ-0002 with contact "Rachel Evans". They are real database rows with ids and
  references, read through ordinary queries; the code does not inject them. Whether to keep or archive them is an operational decision.
* Activity recording and notification delivery are not implemented. The interface says so instead of showing fabricated content.

## 6. Recovery procedure

5D is application-only, and every table it reads or writes already existed at the 5C state. Rolling back therefore needs **no**
database action, and the 5C database must **not** be changed or rolled back for it.

1. **Fastest:** in Vercel, promote or "Instant Rollback" to the previous production deployment (built from `29530b4`, application
   code `3c4d3c4`). The pre-5D build is compatible with the 5C database.
2. **Through Git:** `git revert 175d343` on `main` and push. Vercel redeploys the pre-5D application.
3. **Data written by 5D:** only the user's own `notification_preferences` rows, plus ordinary record, ownership, note and profile edits
   through existing actions. The pre-5D build ignores `notification_preferences`, so they need no clean-up. Record edits are normal
   data and must not be reverted by restoring the database. The project has no backups (Free plan).
4. **Never** redeploy a build older than 5C (`3c4d3c4`) against the 5C database. See Phase 5C section 14.
5. After a rollback, repeat the read-only checks in section 4.

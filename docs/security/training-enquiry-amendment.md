# Training enquiry amendment (client feedback from Tom): design, security and coordinated deployment

Status: implemented and verified locally and on the isolated hosted project. **Nothing is committed, pushed, deployed or applied to production.**
This amendment is deliberately separate from the Phase 5 production deployment (M1 to M4); it can ship before, after or without it.

## 1. What changed, in one table

| Area | Change |
|---|---|
| Website | Landline shown as `020 3923 7888` everywhere, from one source (`SITE.phone`); link is `tel:+442039237888`. |
| Website | `/training/cpc/enquiry` is now a **Training enquiry** form: visitor first chooses **CPC Training** or **General Training** (CPC preselected on the existing URL, `?type=general` opens General). One form, one pipeline. |
| Website | CPC individual driver: licence categories (multi-select), DQC (Yes/No), Digital Tachograph Card (Yes/No), HGV licence duration. Nothing is preselected; **No is a real answer**. |
| Website | CPC employer: company, number of drivers, course format, timing. No personal driving qualifications. General Training: individual or employer, "What training do you need?", timing. |
| Website | Consent text is exactly: "I agree Complex Recruitment may use my details to respond to this enquiry." (required checkbox kept; the Privacy Policy link sits on its own line beneath it). Applied to the training form only. |
| Database | New enum value `general_training` and one new nullable column `enquiries.details jsonb` (versioned structured answers). Two additive migrations. No new table. |
| Admin | **General Training** filter beside CPC Training (automatic from the category map), a "Driving qualifications" / "Workforce training" / "Training required" detail section, "Not provided" handling for historical rows. |

## 2. Data model

`enquiries.type` gains `general_training`; the existing `cpc_training` and every existing row are untouched.

`enquiries.details` (jsonb, nullable) holds the structured answers only for training enquiries:

```json
{ "schema": "training_enquiry", "version": 1,
  "trainingType": "cpc" | "general", "applicantType": "individual" | "employer",
  "participants": 12, "courseFormat": "...", "preferredTiming": "...",
  "trainingRequirements": "...", "additionalInformation": "...",
  "qualifications": { "licenceCategories": ["C","CE"], "otherCategory": "...", "dqc": false,
                      "digitalTachographCard": true, "hgvLicenceDuration": "3_to_6_years" } }
```

* `qualifications` exists **only** for CPC + individual. `false` is a stored answer; a missing answer is absent (never invented).
* The human-readable summary stays in `message`, so the currently deployed Admin application (which does not know `details`) still shows every answer as text. This is what makes the deployment order safe.
* A CHECK constraint (`enquiries_details_shape`) ties the category to the structured data: `cpc_training` requires `trainingType = cpc`, `general_training` requires `general`; schema and version must match; size at most 8 KiB. It is written so a *missing* key fails the check (every comparison is wrapped in `coalesce(..., false)`; an earlier draft let a payload without `applicantType` through, found by the new tests).
* Licence category codes: B, BE, C1, C1E, C, CE, D1, D1E, D, DE, plus `other` (with text) and `none`. These follow GOV.UK "Driving licence categories". GOV.UK writes trailer codes without a plus sign. GOV.UK does not use the word "HGV"; the form says "Large vehicle (HGV)" for C and CE as a recognisable label. The names "DQC" and "Digital Tachograph Card" are used as Tom wrote them; the GOV.UK pages for those could not be fetched, so they are **not independently verified**.

## 3. Backend

`POST /api/enquiries` (unchanged route, Turnstile, rate limit, honeypot, 16 KB cap, strict schemas, service-role insert):

* New kind `training_enquiry` replaces `cpc_training`. The kind is also the Turnstile action, so the client and server must be deployed together (a browser holding the old page would get a validation error until it reloads; documented trade-off).
* The category is **derived** from `trainingType` on the server; the browser can never send `type`, `status`, `owner_id`, `reference`, `employer_id`, `details` or notes (strict schema).
* The rules live in one shared module (`lib/training/options.ts`) used by the form and the server: at least one category; known codes only; no duplicates; "None of these" is exclusive; "Other" needs text and text needs "Other"; DQC and DTC must be answered; a lorry category (C1, C1E, C, CE) contradicts "I do not currently hold an HGV driving licence", and a duration with no lorry category is also a contradiction.
* Questions that do not apply (qualifications for an employer or General Training, a CPC course format on General Training, company or participants on an individual) are **rejected**, not silently kept. The form never sends them.

## 4. Admin

* `enquiryTypeFromDb` gains `general_training: "General Training"`; the type filter list is derived from it, so the filter, the label, the badge and combined status/search filtering follow with no other change. General Training is a separate value, so it never appears under CPC Training.
* `getEnquiryForDetail` selects `details` and **retries without it if the column does not exist** (Postgres 42703), so the application is safe against a database that has not had the column added yet.
* `parseTrainingDetails` never trusts the JSON; unknown values are shown as received text, junk is dropped, "not answered" is `null` and renders as "Not provided". A training enquiry with no structured answers says "Structured answers were not captured for this enquiry" and shows no invented "No".
* Phase 5 label map (`workload.ts`) lists General Training explicitly; staff workload, ownership transfer, activity, audit and notifications needed no code change (see section 6).

## 5. Migrations

| File | Contents | Why separate |
|---|---|---|
| `20261212120000_enquiry_type_general_training.sql` | `alter type enquiry_type add value if not exists 'general_training'` | A new enum value cannot be used in the transaction that adds it. |
| `20261212120100_enquiry_training_details.sql` | `details` column, `enquiries_details_shape` CHECK, `$verify$` self-check | Uses the value, so it runs after the first has committed. |

Both are idempotent, additive, independent of M1 to M4 and sort after M4. Authoritative source: the Admin repository `supabase/migrations`. The website repository has no migrations and must never get any. Existing migration files are untouched. `$verify$` asserts: the enum value, a jsonb `details`, no `authenticated` UPDATE and no `anon` SELECT/INSERT on `details`, and that `viewer_enquiries` has no `details` column.

**Compatibility matrix** (local PostgreSQL harness, `supabase/tests/local/setup.sh`; each build runs the training suite and, where noted, the existing suites):

| Database build | Meaning | Result |
|---|---|---|
| `cx_5c` | production schema today, no training migrations | existing suites unchanged; training suite's DB-dependent cases skip |
| `cx_5c_t` | production today **+ training** (first step of the release) | training 14/14 |
| `cx_5c_t_m1234` | production today + training, **then** M1 to M4 (the real release order) | training 14/14; 5B/5C suites pass |
| `cx_5c_m1234_t` | M1 to M4 first, then training (fresh build; the isolated test project's order) | training 14/14; 5B/5C suites pass |
| `cx_5f_t` | full Phase 5 with fixtures + training | training 14/14; activity, lifecycle and transfer suites pass |

## 6. Phase 5 and security audit

* Viewer: `viewer_enquiries` has an explicit column list (no `details`, no `message`); verified locally and on the hosted project. RLS gives a Viewer no row in `enquiries`.
* Grants: `authenticated` still UPDATEs only `owner_id, status, read_at, archived_at`; `details` is readable by staff, writable by neither staff nor the public; `anon` has no access. No grant or policy was added or changed.
* Activity/audit/notifications (M4): `record_events` reads only id, reference, owner, status and archived state; notifications contain the reference. Verified that a training enquiry produces an activity row and that no submitted text or contact detail appears in activity, notification or audit rows.
* Workload (M1) selects `type::text`; the General Training enquiry is counted, listed and moved by a real ownership transfer (tested).
* Not changed, and noted: the staff `enquiries_insert` policy lets admin-tier users and Recruiters insert enquiries; a staff insert of a training row is still subject to the CHECK.
* No submitted value is logged: the route logs only the reference and kind.

## 7. Coordinated deployment sequence (steps 0 to 3 were done on 2026-12-12; step 4 is pending: see section 11)

Each step is safe to stop after.

| # | Step | State afterwards (compatibility) |
|---|---|---|
| 0 | Take a manual export of `enquiries` (and the rest per the Phase 5 plan; production has no managed backup on the Free plan). | n/a |
| 1 | Apply the **two training migrations** to production. | Deployed Admin and deployed website unchanged and working: the column is nullable, the enum value unused, and the deployed Admin selects named columns. Rollback: nothing to undo (additive); the enum value cannot be dropped but is inert. |
| 2 | Deploy the **minimal Admin** (baseline `175d343`-era code + this amendment, from the worktree branch `feature/general-training-enquiries`). | Admin shows the General Training filter and detail sections; no General rows exist yet. Rollback: redeploy the previous Admin build; rows already stored still display (text in `message`). |
| 3 | Deploy the **website** (branch `feature/training-enquiry-amendments`). | New form live; General Training enquiries now stored and visible in Admin. Rollback: redeploy the previous website build; stored rows remain valid. |
| 4 | Later, separately: Phase 5 (app first, then M1 to M4), using the pending tree, which already contains this amendment. | Training behaviour verified on `cx_5c_t_m1234` and `cx_5c_m1234_t`. |

**Forbidden orders:** website before the migrations (the insert of `details` / `general_training` would fail and the visitor sees the generic error; no data is lost but the form is broken); website before the Admin (rows would store fine, but the currently deployed Admin does not know the `general_training` value: its Type label would be blank; verified harmless, see section 12; that is the reason the Admin step still comes first).
The two training migrations may also be applied together with M1 to M4 in one release, in file-name order, with the same result (tested).

**Recovery:** application rollback does not remove the column or enum value; this is intended and harmless. A database restore (from the manual export / a future managed backup) is only needed for data, not for this change.

## 8. Files changed

Website (`complex-recruitment-website`, branch `feature/training-enquiry-amendments`, uncommitted): `lib/site.ts`, `lib/training/options.ts` (new), `lib/server/intake-schemas.ts`, `lib/server/public-intake.ts`, `lib/forms/public-form.ts`, `app/api/enquiries/route.ts`, `app/training/cpc/enquiry/page.tsx`, `app/contact/page.tsx`, `app/jobs/[slug]/page.tsx`, `components/Header.tsx`, `components/training/CpcEnquiryForm.tsx` renamed to `TrainingEnquiryForm.tsx` and rewritten, `components/forms/FieldGroup.tsx` (new), `components/forms/RadioField.tsx` (new).

Admin, minimal baseline (worktree `../complex-recruitment-admin-training`, branch `feature/general-training-enquiries`, uncommitted): the two migrations, `src/lib/enquiries/{training-details.ts (new),enums.ts,queries.ts,types.ts}`, `src/lib/domain/types.ts`, `src/lib/supabase/database.types.ts`, `src/components/admin/enquiries/detail/{TrainingDetailsSection.tsx (new),EnquirySection.tsx,EnquiryDetailView.tsx}`, `supabase/tests/local/setup.sh`, `tests/db/{_harness.mjs,training-enquiries.test.mjs}`, `tests/{training-details,static-guards}.test.mjs`.

Admin, pending Phase 5 tree: the same files carried forward, plus `src/lib/team/workload.ts` (label), `tests/phase5e-app.test.mjs`, `tests/phase5e2-app.test.mjs`, `tests/phase5f-app.test.mjs` (migration-order offsets only), `tests/auth/training-enquiries.hosted.test.mjs`, `tests/auth/apply-authtest-migrations.sh`, and the temporary preview pages (`src/app/preview-5f/enquiries/**`, `enquiry-data.ts`; removed with the rest of the preview).

Preserved copies: `.claude/review/checkpoints/training-amendment-2026-12-11/` (patches, archives, `SHA256SUMS`).

## 9. Verification results (all synthetic data)

| Layer | Evidence | Result |
|---|---|---|
| Local database | `training-enquiries.test.mjs` on `cx_5c_t`, `cx_5c_t_m1234`, `cx_5c_m1234_t`, `cx_5f_t` | 14/14 on each |
| Local database, whole suite on a clean rebuild | `npm run test:db` (637 earlier + 14) | 651/651 |
| Application unit/static | `npm test` in the baseline worktree | 162/162 |
| Application unit/static | `npm test` in the pending tree | all pass except the 5 guards that fail by design while the temporary preview exists |
| Hosted integration (isolated project) | `npm run test:auth` (the 31 Phase 5 tests + 18 new) | 49/49 |
| Types, lint, build | Admin baseline and preview-free pending copy; website | `tsc`, `eslint` and `next build` clean (website warnings are the existing `<img>` ones) |
| Browser, website | form at desktop and 320/375 px: conditional sections, errors, contradiction message, exclusivity, General switch sends no CPC answer, phone on one line, no overflow | as designed |
| Browser, Admin | synthetic preview (real components, fake rows): General Training filter, CPC filter, combined status + search, detail pages for all six record shapes, dark mode, mobile | as designed |

The 18 hosted tests drive the real pipeline: website copy (port 3300) to the hosted project to the real Admin application copy (port 3200), including rejection cases, honeypot, rate limit, role access, Viewer privacy, historical record, and status/owner/note actions on a General Training enquiry.

**Final numbers (2026-12-12, after the Turnstile and legacy-form work):** hosted suite 49/49 on the final code; website `tsc`, `eslint` (0 errors) and `next build` clean; Admin deployment tree `tsc`, `eslint`, 162 app tests, 470/470 database tests on freshly built databases, `next build` clean; pending tree 651/651 database tests.

**Turnstile (isolated, 2026-12-12):** the production-mode verifier source (copied unchanged apart from removing `server-only`) was exercised with a stubbed Cloudflare response: a matching action and an allow-listed hostname pass; a token minted for the previous action (`cpc_training`), for another form, with a missing action, a foreign or missing hostname, `success:false`, a network failure, an empty allow-list or an unset secret are all refused (12/12). The real widget and the real Cloudflare siteverify were exercised with Cloudflare's published test keys: the always-pass pair stores the enquiry (`ENQ-0063`, `general_training`), the always-fail secret returns 403 and stores nothing, and a missing token with the secret configured returns 403. Cloudflare's dummy responses carry no action, so strict action matching is covered by the stub, not by Cloudflare.

**Not verified, honestly:** a real Turnstile token from the production site key (the embedded browser did not complete the Cloudflare challenge on any form, including the unchanged Contact form, so a real-browser submission is an outstanding live check); real email delivery (none sent by design); the GOV.UK names for DQC and Digital Tachograph Card.

## 10. Test commands

```
# Local database (PostgreSQL 17, trust auth on 54329; rebuild with supabase/tests/local/setup.sh)
DB_TEST=1 DB_TEST_DB=cx_5c_t        node --test tests/db/training-enquiries.test.mjs     # production today + training
DB_TEST=1 DB_TEST_DB=cx_5c_t_m1234  node --test tests/db/training-enquiries.test.mjs     # release order
DB_TEST=1 DB_TEST_DB=cx_5c_m1234_t  node --test tests/db/training-enquiries.test.mjs     # fresh order
DB_TEST=1 DB_TEST_DB=cx_5f_t        node --test tests/db/training-enquiries.test.mjs     # full Phase 5
# Hosted (isolated project only): website copy on :3300, Admin copy on :3200, both with the test project's env
bash tests/auth/apply-authtest-migrations.sh
AUTHTEST=1 node --env-file=.env.authtest.local --test tests/auth/training-enquiries.hosted.test.mjs
```

## 11. Production deployment record (2026-12-12)

| Step | Result |
|---|---|
| Production before | 30 migrations (latest `20261203120000`); enum without `general_training`; no `details` column; 11 enquiries. Schema fingerprint equals the local production-equivalent database (only difference: pgcrypto helper functions that exist locally in `public`). |
| Backup (targeted) | Private folder outside both repositories (mode 700, files 600; FileVault on): `enquiries` and `enquiry_notes` rows, migration history, schema fingerprint, `enquiries` constraints/indexes/triggers/policies, per-table row counts and content hashes for all 23 public tables. Not a full dump: the Supabase CLI dump needs Docker, which is not installed, so the export was done with read-only queries. Storage objects were not touched by this change and were not exported. |
| Restore rehearsal (scratch local database only) | Restoring the backup reproduced the production `enquiries` content hash exactly; applying the two migrations left every existing column byte-identical; simulated damage (rows deleted and altered) was fully recovered from the backup; the documented reverse DDL returned the table to the backup hash. |
| Migrations | `supabase db push --dry-run` listed exactly `20261212120000` and `20261212120100` (from the baseline worktree, which has no M1 to M4). Applied; each runs in its own transaction and ends with its own `$verify$` self-check. |
| After | 32 migrations; enum has `general_training`; `details` is nullable jsonb with `enquiries_details_shape`; 0 rows with details; 11 enquiries with an unchanged content hash; the other 22 tables unchanged; only the three expected schema sections changed (columns +1, constraints +1, enum labels +1). |
| Admin | Commit `a75e26a` on `main` (parent `a3a09ce`), pushed by fast-forward; live Type filter now offers General Training (0 rows), CPC Training (1), all (11); no console errors. Verified by reading the live page only. |
| Website | Commit `72e4f98` on `main` (parent `595665b`), pushed by fast-forward; live form, landline, consent and conditional questions checked at 375, 768 and desktop widths with no horizontal overflow. No enquiry was submitted to production. |

**Migration history for the later Phase 5 release.** The training migrations (`20261212...`) are applied, so M1 to M4 (`202612081...` to `20261211...`) now sort before the latest remote migration. `supabase db push` refuses that by default ("Found local migration files to be inserted before the last migration on remote database") and must be run with `--include-all`; the dry-run with `--include-all` from the pending tree lists exactly M1, M2, M3, M4. No migration repair or renaming is needed and the history stays consistent. Phase 5 must be applied from a tree that contains the training files (the pending tree does).

## 12. Rollback and recovery

Application rollback does not reverse a migration. Order matters:

1. **Problem with new submissions (form, validation, Turnstile):** roll the **website** back first (redeploy `595665b`, or disable the form) so no further General Training or structured rows arrive. Enquiries already received stay valid. Note `595665b` writes `cpc_training` rows without `details`, which the database accepts.
2. **Problem with the Admin display:** redeploy the previous Admin build (`a3a09ce`). Verified on the previous build against the isolated project: General Training enquiries and structured CPC enquiries load without error in the list, the detail page and the dashboard; the Type label is blank, they cannot be filtered by type, and the readable summary in the message is shown. Do this only after step 1 if the website is live, so new rows are not created that the older build shows without a type.
3. **Database:** do not remove anything unless a defect requires it. The enum value cannot be dropped and is inert. To reverse the column (only after exporting `details`, because it holds the structured answers): `alter table public.enquiries drop constraint enquiries_details_shape; alter table public.enquiries drop column details;` (rehearsed on the scratch database; returns the table to its pre-change content hash). Rows typed `general_training` would have to be recorded first; they cannot be re-typed without a decision from the business.
4. **Data loss or corruption:** restore from the private backup using the rehearsed procedure (reload `enquiries` and `enquiry_notes` rows; migration history is unaffected). The Free plan has no managed backup, so a fresh export before any further production change is still required; the Phase 5 plan covers Storage.

Rollback points: website `595665b` (before) and `72e4f98` (after); Admin `a3a09ce` (before) and `a75e26a` (after).

## 13. Known limitations

- The full local database suite is not safe to run twice in a row on the same databases (one early "Phase 5C migration changed no data" check reads databases that other suites have since written to); rebuild with `supabase/tests/local/setup.sh` before each full run. Both full runs on fresh builds pass.
- A browser holding the previous form gets a clear "reload the page" message (HTTP 409) and nothing is stored; the retired `cpc_training` kind is never accepted.
- Real-browser Turnstile token issuance from the production site key and a live end-to-end submission have not been done (they need the owner's approval; see the report).

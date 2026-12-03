# Local database security harness (Phases 5A and 5B)

A throwaway PostgreSQL that emulates the parts of Supabase that matter for privileges, RLS, triggers and
functions: the Supabase roles (`anon`, `authenticated`, `service_role`, `authenticator`, `supabase_auth_admin`,
`supabase_storage_admin`), the `auth` / `storage` schemas, Supabase's default ACLs, and synthetic fixtures
(`@test.invalid` users, no real people, no real CVs).

It is a **model**. It does not run GoTrue, PostgREST or the Storage API, so it proves database behaviour, not HTTP behaviour.
It never touches production and refuses non-local hosts. No Docker is required.

## Setup (macOS, Homebrew)

```bash
brew install postgresql@17
export PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH" LC_ALL=en_US.UTF-8   # LC_ALL avoids a locale start-up error
initdb -U supabase_admin -A trust -D /tmp/cx-pg
pg_ctl -D /tmp/cx-pg -o "-p 54329 -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l /tmp/cx-pg.log start
supabase/tests/local/setup.sh          # builds cx_before, cx_after, cx_5b, cx_5bfx_pre, cx_5bfx; writes .out/matrix_*.tsv and snapshot_*.txt
```

(Use a short TCP-only setup as above: macOS limits Unix socket paths to 103 bytes.)

## Run the regression suite

```bash
DB_TEST_DB=cx_after  DB_TEST_OUT=supabase/tests/local/.out npm run test:db   # expect all pass
DB_TEST_DB=cx_before DB_TEST_OUT=supabase/tests/local/.out npm run test:db   # expect the F-1/F-2/F-3 cases to fail
```

### Phase 5B databases

| Database | Contents |
|---|---|
| `cx_before` | schema before Phase 5A |
| `cx_after` | + Phase 5A migration, base fixtures |
| `cx_5b` | + Phase 5B migration, base fixtures |
| `cx_5bfx_pre` | Phase 5A + extra 5B fixtures (`30_fixtures_5b.sql`), no 5B migration |
| `cx_5bfx` | `cx_5bfx_pre` + Phase 5B migration |

```bash
export DB_TEST_OUT=supabase/tests/local/.out
DB_TEST=1 DB_TEST_DB=cx_after    node --test tests/db/security-regression.test.mjs   # 127 pass
DB_TEST=1 DB_TEST_DB=cx_5b       node --test tests/db/security-regression.test.mjs   # 127 pass (recruiter document counts differ by design)
DB_TEST=1 DB_TEST_DB=cx_5bfx     node --test tests/db/document-access.test.mjs       # 91 pass
DB_TEST=1 DB_TEST_DB=cx_5bfx     node --test tests/db/ownership-integrity.test.mjs   # 22 pass (includes real concurrent sessions)
DB_TEST=1 DB_TEST_DB=cx_5bfx_pre node --test tests/db/document-access.test.mjs       # scoping cases fail: proves they bite
```

`npm run test:db` runs the three files serially with their default database (`cx_after`, `cx_5bfx`, `cx_5bfx`); 248 pass.
It is serial because the concurrency tests commit, then remove, throwaway rows in `cx_5bfx`.

`npm test` is unaffected: the database suite is skipped unless `DB_TEST=1` (set by `npm run test:db`).

## Stop

```bash
pg_ctl -D /tmp/cx-pg stop
```

## Higher-fidelity option

Install Docker Desktop and the Supabase CLI, then `supabase start` and `supabase db reset` run the real stack
(GoTrue, PostgREST, Storage) locally with the repo's migrations. Not available in the session that produced Phase 5A.

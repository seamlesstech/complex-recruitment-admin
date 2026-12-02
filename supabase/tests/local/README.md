# Local database security harness (Phase 5A)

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
supabase/tests/local/setup.sh          # builds cx_before and cx_after, writes .out/matrix_*.tsv and snapshot_*.txt
```

(Use a short TCP-only setup as above: macOS limits Unix socket paths to 103 bytes.)

## Run the regression suite

```bash
DB_TEST_DB=cx_after  DB_TEST_OUT=supabase/tests/local/.out npm run test:db   # expect all pass
DB_TEST_DB=cx_before DB_TEST_OUT=supabase/tests/local/.out npm run test:db   # expect the F-1/F-2/F-3 cases to fail
```

`npm test` is unaffected: the database suite is skipped unless `DB_TEST=1` (set by `npm run test:db`).

## Stop

```bash
pg_ctl -D /tmp/cx-pg stop
```

## Higher-fidelity option

Install Docker Desktop and the Supabase CLI, then `supabase start` and `supabase db reset` run the real stack
(GoTrue, PostgREST, Storage) locally with the repo's migrations. Not available in the session that produced Phase 5A.

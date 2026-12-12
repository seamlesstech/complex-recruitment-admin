#!/usr/bin/env bash
# LOCAL TEST HARNESS ONLY. Builds two throwaway databases on a LOCAL PostgreSQL server:
#   cx_before  every migration up to (not including) the Phase 5A migration, plus synthetic fixtures
#   cx_after   a clone of cx_before with the Phase 5A migration applied
# and records privilege matrices and data fingerprints for both.
#
# Needs a running local PostgreSQL 15+ with a superuser called supabase_admin and trust auth:
#   PGHOST (default 127.0.0.1)  PGPORT (default 54329)
# Output directory: OUT (default ./.out next to this script).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
MIGRATIONS="$HERE/../../migrations"
export PGHOST="${PGHOST:-127.0.0.1}" PGPORT="${PGPORT:-54329}"
OUT="${OUT:-$HERE/.out}"
PHASE_5A="20261202100000_database_security_containment.sql"
PHASE_5B="20261202130000_candidate_document_access_control.sql"
PHASE_5C="20261203120000_staff_security_ownership_and_viewer_privacy.sql"
# Training enquiry amendment (General Training category + structured details). Kept out of every base database so the
# earlier phases keep their exact meaning; applied explicitly to the cx_*_t databases at the end.
TRAIN_1="20261212120000_enquiry_type_general_training.sql"
TRAIN_2="20261212120100_enquiry_training_details.sql"
mkdir -p "$OUT"

case "$PGHOST" in 127.0.0.1|localhost|::1) ;; *) echo "Refusing to run against non-local host: $PGHOST" >&2; exit 2;; esac

admin() { psql -X -q -v ON_ERROR_STOP=1 -U supabase_admin "$@"; }
asrole() { psql -X -q -v ON_ERROR_STOP=1 -U postgres "$@"; }

admin -d postgres -f "$HERE/00_cluster_roles.sql"
admin -d postgres -c "drop database if exists cx_after" -c "drop database if exists cx_before"
admin -d postgres -c "create database cx_before owner postgres"
admin -d cx_before -f "$HERE/10_db_shim.sql"

for f in $(ls "$MIGRATIONS"/*.sql | sort); do
  base="$(basename "$f")"
  [ "$base" = "$PHASE_5A" ] && continue
  [ "$base" = "$PHASE_5B" ] && continue
  [ "$base" = "$TRAIN_1" ] && continue
  [ "$base" = "$TRAIN_2" ] && continue
  [ "$base" = "$PHASE_5C" ] && continue
  asrole -d cx_before -1 -f "$f" >/dev/null || { echo "migration failed: $base" >&2; exit 1; }
done
admin -d cx_before -f "$HERE/20_fixtures.sql"

admin -d cx_before -f "$HERE/matrix.sql"   > "$OUT/matrix_before.tsv"
admin -d cx_before -f "$HERE/snapshot.sql" > "$OUT/snapshot_before.txt"

# Clone, then apply the new migration as `postgres` in a single transaction, as the CLI would.
admin -d postgres -c "create database cx_after template cx_before owner postgres"
asrole -d cx_after -1 -f "$MIGRATIONS/$PHASE_5A" >/dev/null

admin -d cx_after -f "$HERE/matrix.sql"   > "$OUT/matrix_after.tsv"
admin -d cx_after -f "$HERE/snapshot.sql" > "$OUT/snapshot_after.txt"

# ---- Phase 5B -------------------------------------------------------------------------------
#   cx_5b      clone of cx_after + the 5B migration (base fixtures only: for the 5A suite to re-run)
#   cx_5bfx_pre clone of cx_after + the extra 5B fixtures, WITHOUT the 5B migration (shows the gap)
#   cx_5bfx    clone of cx_5bfx_pre + the 5B migration (the document-access suite runs here)
admin -d postgres -c "drop database if exists cx_5bfx" -c "drop database if exists cx_5bfx_pre" -c "drop database if exists cx_5b"
admin -d postgres -c "create database cx_5b template cx_after owner postgres"
asrole -d cx_5b -1 -f "$MIGRATIONS/$PHASE_5B" >/dev/null
admin -d postgres -c "create database cx_5bfx_pre template cx_after owner postgres"
admin -d cx_5bfx_pre -f "$HERE/30_fixtures_5b.sql"
admin -d cx_5bfx_pre -f "$HERE/matrix.sql"   > "$OUT/matrix_5bfx_pre.tsv"
admin -d cx_5bfx_pre -f "$HERE/snapshot.sql" > "$OUT/snapshot_5bfx_pre.txt"
admin -d postgres -c "create database cx_5bfx template cx_5bfx_pre owner postgres"
asrole -d cx_5bfx -1 -f "$MIGRATIONS/$PHASE_5B" >/dev/null
admin -d cx_5bfx -f "$HERE/matrix.sql"   > "$OUT/matrix_5bfx.tsv"
admin -d cx_5bfx -f "$HERE/snapshot.sql" > "$OUT/snapshot_5bfx.txt"

# ---- Phase 5C -------------------------------------------------------------------------------
#   cx_5c_base  clone of cx_5b + the 5C migration (base fixtures only: the 5A suite re-runs here)
#   cx_5c_pre   clone of cx_5bfx + the 5C fixtures, WITHOUT the 5C migration (shows the gap)
#   cx_5c       clone of cx_5c_pre + the 5C migration (the 5C suites, and the 5B suites, run here)
admin -d postgres -c "drop database if exists cx_5c" -c "drop database if exists cx_5c_pre" -c "drop database if exists cx_5c_base"
admin -d postgres -c "create database cx_5c_base template cx_5b owner postgres"
asrole -d cx_5c_base -1 -f "$MIGRATIONS/$PHASE_5C" >/dev/null
admin -d postgres -c "create database cx_5c_pre template cx_5bfx owner postgres"
admin -d cx_5c_pre -f "$HERE/40_fixtures_5c.sql"
admin -d cx_5c_pre -f "$HERE/matrix.sql"   > "$OUT/matrix_5c_pre.tsv"
admin -d cx_5c_pre -f "$HERE/snapshot.sql" > "$OUT/snapshot_5c_pre.txt"
admin -d postgres -c "create database cx_5c template cx_5c_pre owner postgres"
asrole -d cx_5c -1 -f "$MIGRATIONS/$PHASE_5C" >/dev/null
admin -d cx_5c -f "$HERE/matrix.sql"   > "$OUT/matrix_5c.tsv"
admin -d cx_5c -f "$HERE/snapshot.sql" > "$OUT/snapshot_5c.txt"

# ---- Training enquiry amendment -------------------------------------------------------------
#   cx_5c_t   clone of cx_5c (the production database as it is today) + the two training migrations,
#             each in its own transaction as the CLI would (the enum value must commit before it is used)
admin -d postgres -c "drop database if exists cx_5c_t"
admin -d postgres -c "create database cx_5c_t template cx_5c owner postgres"
asrole -d cx_5c_t -1 -f "$MIGRATIONS/$TRAIN_1" >/dev/null
asrole -d cx_5c_t -1 -f "$MIGRATIONS/$TRAIN_2" >/dev/null
echo "built cx_before, cx_after, cx_5b, cx_5bfx_pre, cx_5bfx, cx_5c_base, cx_5c_pre, cx_5c and cx_5c_t; artifacts in $OUT"

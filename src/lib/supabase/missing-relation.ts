/**
 * Phase 5C deployment safety. The Admin app is deployed BEFORE the Phase 5C migration is applied, so for a
 * short window the database still lacks the Viewer views, `team_directory()` and `team_summary()`. A query for
 * one of those objects then fails with one of the codes below. A Viewer then gets an empty, restricted
 * result (never a base-table read); only the non-Viewer Team roster falls back to its previous query. Pure
 * and free of server-only imports so it is unit-testable.
 *
 *   PGRST205  PostgREST: table/view not found in the schema cache
 *   PGRST202  PostgREST: function not found in the schema cache
 *   42P01     Postgres: undefined_table
 *   42883     Postgres: undefined_function
 */
export interface PgErrorShape {
  code?: string | null;
  message?: string | null;
}

const MISSING_OBJECT_CODES = new Set(["PGRST205", "PGRST202", "42P01", "42883"]);

export function isMissingRelationError(error: PgErrorShape | null | undefined): boolean {
  return !!error?.code && MISSING_OBJECT_CODES.has(error.code);
}

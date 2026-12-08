import "server-only";
import { isMissingRelationError, type PgErrorShape } from "@/lib/supabase/missing-relation";

/**
 * Phase 5C: a Viewer's pages read ONLY the allow-listed `viewer_*` views. There is deliberately NO fallback
 * to the base tables: if a view is missing (the short window after the app is deployed and before the
 * migration is applied) or a query is denied, the Viewer sees an empty, restricted page, never personal
 * data. Any other database error is reported as a failure, never silently turned into a different query.
 */
import { VIEWER_ASSIGNED_LABEL } from "./labels";
export { VIEWER_ASSIGNED_LABEL };

export function viewerRows<T>(
  result: { data: T[] | null; error: PgErrorShape | null },
  label: string,
): T[] {
  if (!result.error) return result.data ?? [];
  if (isMissingRelationError(result.error)) {
    console.warn(`${label}: Viewer projection not available yet; showing nothing`);
    return [];
  }
  console.error(`${label} failed:`, result.error.code);
  throw new Error("Could not load this page.");
}

export function viewerCount(
  result: { count: number | null; error: PgErrorShape | null },
  label: string,
): number {
  if (!result.error) return result.count ?? 0;
  if (isMissingRelationError(result.error)) {
    console.warn(`${label}: Viewer projection not available yet; showing 0`);
    return 0;
  }
  console.error(`${label} failed:`, result.error.code);
  throw new Error("Could not load this page.");
}

/** Owner as a Viewer may see it: assigned or not, never who. */
export function viewerOwner(assigned: boolean | null): string | null {
  return assigned ? VIEWER_ASSIGNED_LABEL : null;
}

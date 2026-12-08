/**
 * Phase 5D: the Owner filter on the five operational lists.
 *
 *   "named"       staff who may see owners (administrators, Recruiters): All owners, each assignable
 *                 person, Unassigned;
 *   "assignment"  a Viewer, whose safe projections say only whether a record is assigned, never to whom:
 *                 All records, Assigned, Unassigned.
 *
 * Both filter the rows already loaded for the page (for a Viewer, the `viewer_*` projections), so the
 * Viewer filter needs no extra query and never touches the underlying operational tables.
 * Pure: no server-only imports (tests/phase5d-app.test.mjs).
 */

export type OwnerFilterMode = "named" | "assignment";

export const ALL_OWNERS = "All owners";
export const ALL_RECORDS = "All records";
export const ASSIGNED = "Assigned";
export const UNASSIGNED = "Unassigned";

export interface OwnerFilterOption {
  label: string;
  value: string;
}

export function defaultOwnerFilter(mode: OwnerFilterMode): string {
  return mode === "assignment" ? ALL_RECORDS : ALL_OWNERS;
}

export function ownerFilterOptions(mode: OwnerFilterMode, owners: readonly { name: string }[]): OwnerFilterOption[] {
  if (mode === "assignment") {
    return [ALL_RECORDS, ASSIGNED, UNASSIGNED].map((value) => ({ label: value, value }));
  }
  return [
    { label: ALL_OWNERS, value: ALL_OWNERS },
    ...owners.map((owner) => ({ label: owner.name, value: owner.name })),
    { label: UNASSIGNED, value: UNASSIGNED },
  ];
}

/** `owner` is the row's owner as the page received it: a name, the Viewer "Assigned" label, or null. */
export function matchesOwnerFilter(mode: OwnerFilterMode, filter: string, owner: string | null): boolean {
  if (filter === defaultOwnerFilter(mode)) return true;
  if (filter === UNASSIGNED) return owner === null;
  if (mode === "assignment") return filter === ASSIGNED ? owner !== null : true;
  return owner === filter;
}

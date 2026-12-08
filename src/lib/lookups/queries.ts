import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { OptionItem } from "@/lib/candidates/types";
import type { ProfileRole } from "@/lib/auth/roles";
import { isOperationalRole } from "@/lib/permissions/staff";

/**
 * Small cross-domain lookups (active sectors, active team members) needed
 * by Jobs, Candidates and Applications alike. Extracted here once the third
 * domain needed them, as the note in candidates/queries.ts anticipated —
 * still plain "server-only" functions under the caller's own RLS session,
 * not a repository framework. jobs/queries.ts and candidates/queries.ts
 * re-export these so their existing import sites are unchanged.
 */

export async function getSectorOptions(): Promise<OptionItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sectors")
    .select("id, name")
    .eq("is_active", true)
    .order("name");

  if (error) {
    console.error("getSectorOptions failed:", error);
    throw new Error("Could not load sectors.");
  }
  return data;
}

/**
 * Who a record may be assigned to, in EVERY operational module (jobs, candidates, applications, staff
 * requests, enquiries). The database refuses any other assignee (ownership guards in
 * 20261202130000_candidate_document_access_control.sql, extended to jobs, staff requests and enquiries in
 * 20261203120000_staff_security_ownership_and_viewer_privacy.sql), so every owner selector and owner filter
 * offers only ACTIVE Super Admins, Admin/Managers and Recruiters, never a Viewer, Invited or Disabled member.
 * There is deliberately no unrestricted "all active members" selector.
 */
export const ASSIGNABLE_ROLES = ["super_admin", "admin_manager", "recruiter"] as const;

export async function getAssignableOwnerOptions(): Promise<OptionItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, display_name")
    .eq("status", "active")
    .in("role", [...ASSIGNABLE_ROLES])
    .order("display_name");

  if (error) {
    console.error("getAssignableOwnerOptions failed:", error);
    throw new Error("Could not load team members.");
  }
  return data.map((row) => ({ id: row.id, name: row.display_name }));
}

/**
 * Phase 5D: the owner choices a list page needs. A Viewer never sees who owns a record (their lists filter
 * by Assigned / Unassigned from the safe projections), so nothing about staff is read for them.
 */
export async function ownerOptionsFor(role: ProfileRole): Promise<OptionItem[]> {
  return isOperationalRole(role) ? getAssignableOwnerOptions() : [];
}

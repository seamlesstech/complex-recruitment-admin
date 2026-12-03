import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { OptionItem } from "@/lib/candidates/types";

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

export async function getOwnerOptions(): Promise<OptionItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, display_name")
    .eq("status", "active")
    .order("display_name");

  if (error) {
    console.error("getOwnerOptions failed:", error);
    throw new Error("Could not load team members.");
  }
  return data.map((row) => ({ id: row.id, name: row.display_name }));
}

/**
 * Phase 5B: who a candidate or application may be assigned to. The database refuses any other
 * assignee (see the ownership guards in 20261202130000_candidate_document_access_control.sql), so
 * these two selectors offer only ACTIVE Super Admins, Admin/Managers and Recruiters, never a Viewer.
 * The other modules keep getOwnerOptions() until the wider assignment audit (Phase 5C).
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

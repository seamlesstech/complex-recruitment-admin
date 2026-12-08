import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";
import { getRoleLabel, getStatusLabel } from "@/lib/auth/roles";
import { resolveCurrentProfile } from "@/lib/auth/profile";
import { isViewerSession } from "@/lib/auth/viewer-access";
import { isMissingRelationError } from "@/lib/supabase/missing-relation";
import type { TeamMember } from "@/lib/domain/types";
import type { TeamRoleSummary, TeamWorkload } from "./types";

/**
 * Real Team roster + workload. The roster comes straight from
 * public.profiles (RLS: profiles_select_active only returns rows to an
 * active caller, and returns every profile regardless of that row's own
 * status — see rls_foundation.sql's profiles_select_active policy, which
 * gates on the CALLER's status, not the target row's). Workload is real,
 * live ownership data across the four operational tables, keyed directly by
 * profiles.id (== the TeamMember.id every roster row already carries), with
 * "still open" mirroring each screen's own terminal statuses. Invited and
 * Disabled members always show zero workload by construction: only rows
 * whose id matches a real owner_id count, and no code path invents a number
 * for an id that never appears as an owner_id.
 */

const EMPTY_WORKLOAD: TeamWorkload = {
  jobs: 0,
  applications: 0,
  staffRequests: 0,
  enquiries: 0,
  total: 0,
};

type ProfileRow = {
  id: string;
  display_name: string;
  email: string | null;
  initials: string | null;
  role: Database["public"]["Enums"]["profile_role"];
  status: Database["public"]["Enums"]["profile_status"];
  invited_at: string | null;
  joined_at: string | null;
};

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function describeActivity(row: ProfileRow): string {
  if (row.status === "invited") {
    return row.invited_at ? `Invited ${formatDate(row.invited_at)}` : "Invited";
  }
  if (row.joined_at) return `Joined ${formatDate(row.joined_at)}`;
  return "—";
}

function mapProfileToTeamMember(row: ProfileRow): TeamMember {
  return {
    id: row.id,
    name: row.display_name,
    email: row.email ?? "",
    initials: row.initials || initialsFromName(row.display_name),
    role: getRoleLabel(row.role) as TeamMember["role"],
    status: getStatusLabel(row.status) as TeamMember["status"],
    lastActive: describeActivity(row),
    joinedAt: row.joined_at,
    invitedAt: row.invited_at,
  };
}

/**
 * Phase 5C: staff sign-in emails are no longer readable from public.profiles by any client; the roster
 * comes from the team_directory() function, which returns emails only to administrators, Recruiters and
 * the person themselves, returns only Active members (plus yourself) to Recruiters, and returns only the
 * caller's own row to a Viewer.
 *
 * Deployment safety: until the Phase 5C migration is applied the function does not exist. A Viewer then
 * gets only their own row (never the whole roster); other roles fall back to the previous direct read,
 * which on the pre-5C database still has the email column. After the migration the function is always
 * present, so the fallback is never taken. Any other error is a failure, never a different query.
 */
export async function getTeamMembers(): Promise<TeamMember[]> {
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("team_directory");
  if (!error) {
    return (data as ProfileRow[]).map(mapProfileToTeamMember);
  }
  if (!isMissingRelationError(error)) {
    console.error("getTeamMembers failed:", error.code);
    throw new Error("Could not load the team.");
  }

  if (await isViewerSession()) return getOwnRowOnly();

  const fallback = await supabase
    .from("profiles")
    .select("id, display_name, email, initials, role, status, invited_at, joined_at")
    .order("display_name", { ascending: true });
  if (fallback.error) {
    console.error("getTeamMembers (fallback) failed:", fallback.error.code);
    throw new Error("Could not load the team.");
  }
  return (fallback.data as ProfileRow[]).map(mapProfileToTeamMember);
}

/** The caller's own row, without reading the email column (it comes from the verified session). */
async function getOwnRowOnly(): Promise<TeamMember[]> {
  const resolution = await resolveCurrentProfile();
  if (resolution.kind !== "active") return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, display_name, initials, role, status, invited_at, joined_at")
    .eq("id", resolution.profile.id)
    .maybeSingle();
  if (error || !data) {
    if (error) console.error("getTeamMembers (own row) failed:", error.code);
    return [];
  }
  return [mapProfileToTeamMember({ ...data, email: resolution.profile.email || null })];
}

/**
 * Phase 5C: aggregate oversight for a Viewer: how many Active members hold each role, with no names,
 * emails or individual records. Returns null before the migration (the function does not exist yet).
 */
export async function getTeamSummary(): Promise<TeamRoleSummary[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("team_summary");
  if (error) {
    if (isMissingRelationError(error)) return null;
    console.error("getTeamSummary failed:", error.code);
    throw new Error("Could not load the team summary.");
  }
  return (data ?? []).map((row) => ({
    role: getRoleLabel(row.role) as TeamMember["role"],
    activeMembers: row.active_members,
  }));
}

function tally(rows: { owner_id: string | null }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { owner_id } of rows) {
    if (owner_id) counts.set(owner_id, (counts.get(owner_id) ?? 0) + 1);
  }
  return counts;
}

/**
 * Workload per member. A Viewer gets no per-person workload (Phase 5C: ownership is shown to them only as
 * assigned / unassigned), so no ownership data is queried for them at all.
 */
export async function getTeamWorkloadByMemberId(
  members: TeamMember[],
): Promise<Record<string, TeamWorkload>> {
  if (await isViewerSession()) {
    return Object.fromEntries(members.map((member) => [member.id, EMPTY_WORKLOAD]));
  }

  const supabase = await createClient();

  const [jobs, applications, staffRequests, enquiries] = await Promise.all([
    supabase
      .from("jobs")
      .select("owner_id")
      .is("archived_at", null)
      .not("owner_id", "is", null)
      .neq("status", "closed"),
    supabase
      .from("applications")
      .select("owner_id")
      .is("archived_at", null)
      .not("owner_id", "is", null)
      .not("status", "in", "(placed,rejected,withdrawn)"),
    supabase
      .from("staff_requests")
      .select("owner_id")
      .is("archived_at", null)
      .not("owner_id", "is", null)
      .not("status", "in", "(filled,closed)"),
    supabase
      .from("enquiries")
      .select("owner_id")
      .is("archived_at", null)
      .not("owner_id", "is", null)
      .not("status", "in", "(converted,closed)"),
  ]);
  const error = jobs.error ?? applications.error ?? staffRequests.error ?? enquiries.error;
  if (error) {
    console.error("getTeamWorkloadByMemberId failed:", error);
    throw new Error("Could not load team workload.");
  }

  const jobCounts = tally(jobs.data ?? []);
  const applicationCounts = tally(applications.data ?? []);
  const staffRequestCounts = tally(staffRequests.data ?? []);
  const enquiryCounts = tally(enquiries.data ?? []);

  return Object.fromEntries(
    members.map((member) => {
      const workload = {
        jobs: jobCounts.get(member.id) ?? 0,
        applications: applicationCounts.get(member.id) ?? 0,
        staffRequests: staffRequestCounts.get(member.id) ?? 0,
        enquiries: enquiryCounts.get(member.id) ?? 0,
      };
      return [
        member.id,
        member.status === "Active"
          ? { ...workload, total: workload.jobs + workload.applications + workload.staffRequests + workload.enquiries }
          : EMPTY_WORKLOAD,
      ];
    }),
  );
}

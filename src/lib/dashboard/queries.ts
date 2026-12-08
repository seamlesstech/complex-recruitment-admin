import "server-only";
import { createClient } from "@/lib/supabase/server";
import { getNewApplicationCount, getRecentApplications } from "@/lib/applications/queries";
import {
  getCandidateCount,
  getCandidatesRegisteredThisMonthCount,
} from "@/lib/candidates/queries";
import { getNewEnquiryCount } from "@/lib/enquiries/queries";
import { getOpenJobsSummary } from "@/lib/jobs/queries";
import {
  getRecentStaffRequests,
  getStaffRequestDashboardCounts,
} from "@/lib/staff-requests/queries";
import type { RecentApplication } from "@/lib/applications/types";
import type { AttentionItem, Metric, StaffRequest } from "@/lib/domain/types";
import type { WorkRow } from "./work";

/**
 * Composes the Dashboard purely from the live domain queries (each still
 * RLS-scoped to the viewer). No business logic lives here beyond turning
 * real counts into the existing Metric / AttentionItem display shapes —
 * nothing is invented to fill the panels. Enquiries feed only the
 * "Needs your attention" panel (the approved metrics row has no Enquiries
 * card).
 */

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return count === 1 ? singular : pluralForm;
}

export interface DashboardData {
  metrics: Metric[];
  attentionItems: AttentionItem[];
  recentApplications: RecentApplication[];
  recentStaffRequests: StaffRequest[];
}

export async function getDashboardData(): Promise<DashboardData> {
  const [
    jobs,
    newApplications,
    staffRequestCounts,
    registeredCandidates,
    registeredThisMonth,
    recentApplications,
    recentStaffRequests,
    newEnquiries,
  ] = await Promise.all([
    getOpenJobsSummary(),
    getNewApplicationCount(),
    getStaffRequestDashboardCounts(),
    getCandidateCount(),
    getCandidatesRegisteredThisMonthCount(),
    getRecentApplications(),
    getRecentStaffRequests(),
    getNewEnquiryCount(),
  ]);

  const closingSoonCount = jobs.closingSoon.length;

  const metrics: Metric[] = [
    {
      id: "open-jobs",
      label: "Open jobs",
      value: jobs.openCount,
      context:
        closingSoonCount > 0
          ? `${closingSoonCount} closing within 7 days`
          : "None closing within 7 days",
      href: "/jobs",
    },
    {
      id: "new-applications",
      label: "New applications",
      value: newApplications,
      context: "Awaiting review",
      href: "/applications",
      needsAttention: newApplications > 0,
    },
    {
      id: "new-staff-requests",
      label: "New staff requests",
      value: staffRequestCounts.newCount,
      context: `${staffRequestCounts.newUnassignedCount} unassigned`,
      href: "/staff-requests",
      needsAttention: staffRequestCounts.newCount > 0,
    },
    {
      id: "registered-candidates",
      label: "Registered candidates",
      value: registeredCandidates,
      context: `${registeredThisMonth} registered this month`,
      href: "/candidates",
    },
  ];

  // Each item appears only when its real underlying condition holds.
  const attentionItems: AttentionItem[] = [];

  if (newApplications > 0) {
    attentionItems.push({
      id: "new-applications",
      title: `${newApplications} new ${plural(newApplications, "application")} awaiting review`,
      context: "Still at status New",
      href: "/applications",
      urgent: true,
    });
  }

  const unassigned = staffRequestCounts.activeUnassignedCount;
  if (unassigned > 0) {
    attentionItems.push({
      id: "unassigned-staff-requests",
      title: `${unassigned} ${plural(unassigned, "staff request")} not yet assigned`,
      context: "Waiting on an owner",
      href: "/staff-requests",
      urgent: true,
    });
  }

  if (newEnquiries > 0) {
    attentionItems.push({
      id: "new-enquiries",
      title: `${newEnquiries} new ${plural(newEnquiries, "enquiry", "enquiries")} to triage`,
      context: "Still at status New",
      href: "/enquiries",
    });
  }

  if (closingSoonCount > 0) {
    const [first] = jobs.closingSoon;
    const more = closingSoonCount > 1 ? ` and ${closingSoonCount - 1} more` : "";
    attentionItems.push({
      id: "jobs-closing-soon",
      title: `${closingSoonCount} ${plural(closingSoonCount, "vacancy", "vacancies")} closing within 7 days`,
      context: `${first.title} — ${first.employer}${more}`,
      href: "/jobs",
    });
  }

  return { metrics, attentionItems, recentApplications, recentStaffRequests };
}

export type { WorkRow } from "./work";

/**
 * Phase 5D: real ownership counts for the "Your work" / "Work allocation" panel (assigned to you, unassigned, all open). Operational roles only:
 * a Viewer never reaches this (they see assigned / unassigned only as a flag, never per person). "Open"
 * uses the same terminal statuses as Team workload, so the two screens agree. Counts only, read with the
 * caller's own session (row-level security applies); nothing is estimated.
 */
export async function getWorkSummary(profileId: string): Promise<WorkRow[]> {
  const supabase = await createClient();

  const jobs = () =>
    supabase.from("jobs").select("id", { count: "exact", head: true }).is("archived_at", null).neq("status", "closed");
  const candidates = () =>
    supabase.from("candidates").select("id", { count: "exact", head: true }).is("archived_at", null);
  const applications = () =>
    supabase
      .from("applications")
      .select("id", { count: "exact", head: true })
      .is("archived_at", null)
      .not("status", "in", "(placed,rejected,withdrawn)");
  const staffRequests = () =>
    supabase
      .from("staff_requests")
      .select("id", { count: "exact", head: true })
      .is("archived_at", null)
      .not("status", "in", "(filled,closed)");
  const enquiries = () =>
    supabase
      .from("enquiries")
      .select("id", { count: "exact", head: true })
      .is("archived_at", null)
      .not("status", "in", "(converted,closed)");

  // `scope` states exactly what each count includes; it must match the filters above.
  const sources = [
    { module: "jobs", label: "Jobs", scope: "Draft and open vacancies", href: "/jobs", query: jobs },
    {
      module: "candidates",
      label: "Candidates",
      scope: "Every candidate not archived: candidates have no closed status",
      href: "/candidates",
      query: candidates,
    },
    {
      module: "applications",
      label: "Applications",
      scope: "Not yet placed, rejected or withdrawn",
      href: "/applications",
      query: applications,
    },
    {
      module: "staff-requests",
      label: "Staff requests",
      scope: "Not yet filled or closed",
      href: "/staff-requests",
      query: staffRequests,
    },
    { module: "enquiries", label: "Enquiries", scope: "Not yet converted or closed", href: "/enquiries", query: enquiries },
  ] as const;

  const results = await Promise.all(
    sources.flatMap((source) => [
      source.query().eq("owner_id", profileId),
      source.query().is("owner_id", null),
      source.query(),
    ]),
  );
  const failed = results.find((result) => result.error);
  if (failed?.error) {
    console.error("getWorkSummary failed:", failed.error.code);
    throw new Error("Could not load your work summary.");
  }

  return sources.map((source, index) => ({
    module: source.module,
    label: source.label,
    scope: source.scope,
    href: source.href,
    mine: results[index * 3].count ?? 0,
    unassigned: results[index * 3 + 1].count ?? 0,
    total: results[index * 3 + 2].count ?? 0,
  }));
}

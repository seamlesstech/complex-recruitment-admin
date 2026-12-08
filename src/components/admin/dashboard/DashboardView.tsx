import Link from "next/link";
import { Plus } from "lucide-react";
import { MetricCard } from "@/components/admin/MetricCard";
import { AttentionList } from "@/components/admin/dashboard/AttentionList";
import { RecentApplicationsPanel } from "@/components/admin/dashboard/RecentApplicationsPanel";
import { StaffRequestsPanel } from "@/components/admin/dashboard/StaffRequestsPanel";
import { WorkPanel } from "@/components/admin/dashboard/WorkPanel";
import type { RecentApplication } from "@/lib/applications/types";
import type { AttentionItem, Metric, StaffRequest } from "@/lib/domain/types";
import type { WorkRow } from "@/lib/dashboard/work";
import type { ProfileRole } from "@/lib/auth/roles";
import { canCreateRecord, isAdministrator, isOperationalRole } from "@/lib/permissions/staff";

/**
 * Phase 5D: the Dashboard's presentation, given data already read with the caller's own session (see
 * app/(admin)/page.tsx). Kept separate from the data loading so the same markup is what ships.
 */
export function DashboardView({
  role,
  greeting,
  firstName,
  metrics,
  attentionItems,
  recentApplications,
  recentStaffRequests,
  work,
}: {
  role: ProfileRole;
  greeting: string;
  firstName: string;
  metrics: Metric[];
  attentionItems: AttentionItem[];
  recentApplications: RecentApplication[];
  recentStaffRequests: StaffRequest[];
  /** Operational roles only; null for a Viewer. */
  work: WorkRow[] | null;
}) {
  const operational = isOperationalRole(role);
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-fg">
            {greeting}, {firstName}.
          </h1>
          <p className="text-sm text-fg-muted">
            {operational
              ? "Here’s what needs attention across Complex Recruitment today."
              : "An overview of recruitment activity across Complex Recruitment. Personal details are not shown for your role."}
          </p>
        </div>
        {canCreateRecord(role) ? (
          <Link
            href="/jobs/new"
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-md bg-complex-red px-4 text-sm font-medium text-white transition-colors duration-150 hover:bg-complex-red/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red"
          >
            <Plus size={16} strokeWidth={2.25} />
            Create job
          </Link>
        ) : null}
      </div>

      <section className="flex flex-col gap-3" aria-labelledby="org-totals-title">
        <h2 id="org-totals-title" className="text-sm font-semibold text-fg">
          Across Complex Recruitment
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {metrics.map((metric) => (
            <MetricCard
              key={metric.id}
              label={metric.label}
              value={metric.value}
              context={metric.context}
              href={metric.href}
              needsAttention={metric.needsAttention}
            />
          ))}
        </div>
      </section>

      {work ? (
        <WorkPanel rows={work} variant={isAdministrator(role) ? "administrator" : "recruiter"} />
      ) : null}

      <AttentionList items={attentionItems} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <RecentApplicationsPanel applications={recentApplications} />
        </div>
        <div className="flex flex-col gap-6">
          <StaffRequestsPanel requests={recentStaffRequests} />
        </div>
      </div>
    </div>
  );
}

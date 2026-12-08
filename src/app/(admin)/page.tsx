import { DashboardView } from "@/components/admin/dashboard/DashboardView";
import { getDashboardData, getWorkSummary } from "@/lib/dashboard/queries";
import { greetingFor } from "@/lib/dashboard/greeting";
import { requireActiveProfile } from "@/lib/auth/profile";
import { isOperationalRole } from "@/lib/permissions/staff";

export default async function DashboardPage() {
  // requireActiveProfile() is React cache()-memoized per request, so this is not a second database round
  // trip: the (admin) layout already calls it to authorize the request.
  const profile = await requireActiveProfile();
  const operational = isOperationalRole(profile.role);

  // Every number below is a live count read with the caller's own session (row-level security applies;
  // a Viewer's counts come from the Phase 5C safe views). There is no activity feed: activity history
  // is not recorded yet (Phase 5F), so nothing is shown in its place.
  const [{ metrics, attentionItems, recentApplications, recentStaffRequests }, work] = await Promise.all([
    getDashboardData(),
    operational ? getWorkSummary(profile.id) : Promise.resolve(null),
  ]);

  const firstName = profile.displayName.split(/\s+/)[0] || profile.displayName;

  return (
    <DashboardView
      role={profile.role}
      greeting={greetingFor(new Date())}
      firstName={firstName}
      metrics={metrics}
      attentionItems={attentionItems}
      recentApplications={recentApplications}
      recentStaffRequests={recentStaffRequests}
      work={work}
    />
  );
}

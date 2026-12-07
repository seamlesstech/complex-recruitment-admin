import { TeamPageClient } from "@/components/admin/team/TeamPageClient";
import { isViewerSession } from "@/lib/auth/viewer-access";
import { getTeamMembers, getTeamSummary, getTeamWorkloadByMemberId } from "@/lib/team/queries";

export default async function TeamPage() {
  const teamMembers = await getTeamMembers();
  const workloadByMemberId = await getTeamWorkloadByMemberId(teamMembers);
  // Phase 5C: a Viewer sees only their own row plus how many Active members hold each role.
  const roleSummary = (await isViewerSession()) ? await getTeamSummary() : null;

  return (
    <TeamPageClient
      teamMembers={teamMembers}
      workloadByMemberId={workloadByMemberId}
      roleSummary={roleSummary}
    />
  );
}

import type { TeamMember } from "@/lib/domain/types";

/** A team member's count of still-open, non-archived records they own. */
export interface TeamWorkload {
  jobs: number;
  applications: number;
  staffRequests: number;
  enquiries: number;
  total: number;
}

/** Phase 5C: Active members per role, the aggregate a Viewer sees instead of the roster. */
export interface TeamRoleSummary {
  role: TeamMember["role"];
  activeMembers: number;
}

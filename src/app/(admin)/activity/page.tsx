import { requireActiveProfile } from "@/lib/auth/profile";
import { ActivityPageContent } from "@/components/admin/states/FeatureStates";

/**
 * Phase 5D: activity history is not recorded yet (the event writers belong to Phase 5F). Viewers have no
 * activity access at all (Phase 5C closes activity_events to them); canAccessArea(profile.role, "activity")
 * inside ActivityPageContent gives them the restricted state.
 */
export default async function ActivityPage() {
  const profile = await requireActiveProfile();
  return <ActivityPageContent role={profile.role} />;
}

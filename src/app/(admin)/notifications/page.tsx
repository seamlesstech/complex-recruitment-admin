import { requireActiveProfile } from "@/lib/auth/profile";
import { NotificationsPageContent } from "@/components/admin/states/FeatureStates";

/**
 * Phase 5D: notifications are not delivered yet (Phase 5F), so there is nothing to list and no unread
 * count. canAccessArea(profile.role, "notifications") inside NotificationsPageContent restricts Viewers.
 */
export default async function NotificationsPage() {
  const profile = await requireActiveProfile();
  return <NotificationsPageContent role={profile.role} />;
}

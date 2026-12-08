import { requireActiveProfile } from "@/lib/auth/profile";
import { canAccessArea } from "@/lib/permissions/staff";
import { getNotificationPreferences } from "@/lib/settings/queries";
import { SettingsPageClient } from "@/components/admin/settings/SettingsPageClient";
import { isSettingsSection, SETTINGS_SECTIONS, type SettingsSection } from "@/components/admin/settings/SettingsNav";

/**
 * Phase 5D: Settings reads real data on the server: the member's own profile (from the session-verified
 * profile row) and their effective notification preferences. `?section=` opens a section directly.
 * Viewers have no notifications, so they get no notification preferences section.
 */
export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const profile = await requireActiveProfile();
  const hasNotifications = canAccessArea(profile.role, "notifications");
  const sections: SettingsSection[] = SETTINGS_SECTIONS.filter(
    (section) => section !== "notifications" || hasNotifications,
  );

  const requested = (await searchParams).section;
  const initialSection: SettingsSection =
    isSettingsSection(requested) && sections.includes(requested) ? requested : "profile";

  const preferences = hasNotifications ? await getNotificationPreferences() : null;

  return (
    <SettingsPageClient
      sections={sections}
      initialSection={initialSection}
      preferences={preferences}
      accountStatus={profile.status}
    />
  );
}

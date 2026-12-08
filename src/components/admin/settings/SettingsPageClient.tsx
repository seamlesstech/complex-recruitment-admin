"use client";

import { useState } from "react";
import { AppearanceSection } from "./AppearanceSection";
import { NotificationsSection } from "./NotificationsSection";
import { ProfileSection } from "./ProfileSection";
import { SecuritySection } from "./SecuritySection";
import { SettingsNav, type SettingsSection } from "./SettingsNav";
import type { NotificationPreferenceRow } from "@/lib/settings/queries";
import type { ProfileStatus } from "@/lib/auth/roles";

export function SettingsPageClient({
  sections,
  initialSection,
  preferences,
  accountStatus,
}: {
  sections: SettingsSection[];
  initialSection: SettingsSection;
  /** null when the member has no notifications section, or the preferences could not be loaded. */
  preferences: NotificationPreferenceRow[] | null;
  accountStatus: ProfileStatus;
}) {
  const [activeSection, setActiveSection] = useState<SettingsSection>(initialSection);

  function changeSection(section: SettingsSection) {
    setActiveSection(section);
    // Keep the address shareable and the back button sensible without a server round trip.
    window.history.replaceState(null, "", `/settings?section=${section}`);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Settings</h1>
        <p className="text-sm text-fg-muted">
          {sections.includes("notifications")
            ? "Manage your profile, appearance and notification preferences."
            : "Manage your profile and appearance."}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[200px_minmax(0,1fr)] lg:items-start">
        <SettingsNav active={activeSection} onChange={changeSection} sections={sections} />

        <div className="flex flex-col gap-6">
          {activeSection === "profile" ? <ProfileSection accountStatus={accountStatus} /> : null}
          {activeSection === "appearance" ? <AppearanceSection /> : null}
          {activeSection === "notifications" && sections.includes("notifications") ? (
            <NotificationsSection preferences={preferences} />
          ) : null}
          {activeSection === "security" ? <SecuritySection /> : null}
        </div>
      </div>
    </div>
  );
}

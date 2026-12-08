import { canAccessArea } from "@/lib/permissions/staff";
import type { ProfileRole } from "@/lib/auth/roles";
import { StatePanel } from "./StatePanel";

/**
 * Phase 5D: the Activity and Notifications pages. Neither feature is switched on yet (Phase 5F), so each
 * says so instead of showing invented events or an unread count. Viewers have neither area, so they get
 * the restricted state instead of the feature notice.
 */

function PageHeader({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
      <p className="text-sm text-fg-muted">{description}</p>
    </div>
  );
}

export function ActivityPageContent({ role }: { role: ProfileRole }) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Activity" description="A history of changes made across Complex Admin." />
      {canAccessArea(role, "activity") ? (
        <StatePanel
          kind="unavailable"
          title="Activity history isn’t being recorded yet"
          message="Once activity recording is switched on, changes to jobs, candidates, applications, staff requests and enquiries will appear here, limited to the records you can access."
          action={{ href: "/", label: "Back to dashboard" }}
        />
      ) : (
        <StatePanel
          kind="restricted"
          title="Restricted for your role"
          message="Activity history describes individual records and staff actions, which the Viewer role can’t see."
          action={{ href: "/", label: "Back to dashboard" }}
        />
      )}
    </div>
  );
}

export function NotificationsPageContent({ role }: { role: ProfileRole }) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Notifications" description="Updates about the records and work that concern you." />
      {canAccessArea(role, "notifications") ? (
        <StatePanel
          kind="unavailable"
          title="Notifications aren’t switched on yet"
          message="You won’t miss anything here: no notifications are being sent at the moment. Your notification preferences are saved in Settings and will apply once notifications are enabled."
          action={{ href: "/settings?section=notifications", label: "Review notification preferences" }}
        />
      ) : (
        <StatePanel
          kind="restricted"
          title="Restricted for your role"
          message="Notifications are about individual records and assignments, which the Viewer role doesn’t work with."
          action={{ href: "/", label: "Back to dashboard" }}
        />
      )}
    </div>
  );
}

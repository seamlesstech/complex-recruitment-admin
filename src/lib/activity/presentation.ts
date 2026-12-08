import type { ActivityEntityType, ActivityEvent, Notification } from "@/lib/domain/types";

/**
 * Presentation helpers kept for the Phase 5F activity and notification feeds (ActivityFeed,
 * NotificationsFeed). No data lives here: activity events and notifications are not recorded yet, so
 * nothing in the app renders these feeds today.
 */
export const entityTypeLabels: Record<ActivityEntityType, string> = {
  job: "Job",
  application: "Application",
  candidate: "Candidate",
  "staff-request": "Staff Request",
  enquiry: "Enquiry",
};

export function entityHref(entityType: ActivityEntityType, entityId: string): string {
  switch (entityType) {
    case "job":
      return `/jobs/${entityId}/edit`;
    case "application":
      return `/applications/${entityId}`;
    case "candidate":
      return `/candidates/${entityId}`;
    case "staff-request":
      return `/staff-requests/${entityId}`;
    case "enquiry":
      return `/enquiries/${entityId}`;
  }
}

export interface ActivityGroup {
  heading: string;
  events: ActivityEvent[];
}

export interface NotificationGroup {
  heading: string;
  notifications: Notification[];
}

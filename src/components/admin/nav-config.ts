import {
  Activity,
  Briefcase,
  ClipboardList,
  FileText,
  LayoutDashboard,
  MessageSquare,
  Settings,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { canAccessArea, type AdminArea } from "@/lib/permissions/staff";
import type { ProfileRole } from "@/lib/auth/roles";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** The area this entry opens; the entry is shown only when canAccessArea allows it. */
  area: AdminArea;
}

export const mainNavItems: NavItem[] = [
  { label: "Dashboard", href: "/", icon: LayoutDashboard, area: "dashboard" },
  { label: "Jobs", href: "/jobs", icon: Briefcase, area: "jobs" },
  { label: "Applications", href: "/applications", icon: FileText, area: "applications" },
  { label: "Candidates", href: "/candidates", icon: Users, area: "candidates" },
  { label: "Staff Requests", href: "/staff-requests", icon: ClipboardList, area: "staff-requests" },
  { label: "Enquiries", href: "/enquiries", icon: MessageSquare, area: "enquiries" },
];

export const managementNavItems: NavItem[] = [
  { label: "Activity", href: "/activity", icon: Activity, area: "activity" },
];

export const bottomNavItems: NavItem[] = [
  { label: "Team", href: "/team", icon: UsersRound, area: "team" },
  { label: "Settings", href: "/settings", icon: Settings, area: "settings" },
];

export const allNavItems: NavItem[] = [
  ...mainNavItems,
  ...managementNavItems,
  ...bottomNavItems,
];

/**
 * Phase 5D: the entries this role may open. Hiding an entry is presentation only: every page also checks
 * the area on the server, and the database filters the data regardless.
 */
export function visibleNavItems(items: NavItem[], role: ProfileRole | null | undefined): NavItem[] {
  return items.filter((item) => canAccessArea(role, item.area));
}

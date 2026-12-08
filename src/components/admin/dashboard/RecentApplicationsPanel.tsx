import { SectionHeader } from "@/components/admin/SectionHeader";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { Avatar } from "@/components/admin/Avatar";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/admin/table";
import type { RecentApplication } from "@/lib/applications/types";
import { VIEWER_ASSIGNED_LABEL } from "@/lib/viewer/labels";

function initialsFor(name: string) {
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function RecentApplicationsPanel({
  applications,
}: {
  applications: RecentApplication[];
}) {
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        title="Recent applications"
        actionLabel="View all"
        actionHref="/applications"
      />
      <div className="rounded-lg border border-surface-secondary bg-card p-4">
        {applications.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-fg-muted">
            No applications yet.
          </p>
        ) : (
          <Table>
            <TableHead>
              <TableHeaderCell className="whitespace-nowrap">
                Candidate
              </TableHeaderCell>
              <TableHeaderCell>Role</TableHeaderCell>
              <TableHeaderCell>Sector</TableHeaderCell>
              <TableHeaderCell className="whitespace-nowrap">
                Applied
              </TableHeaderCell>
              <TableHeaderCell className="whitespace-nowrap">
                Status
              </TableHeaderCell>
              <TableHeaderCell className="whitespace-nowrap">
                Assignee
              </TableHeaderCell>
            </TableHead>
            <TableBody>
              {applications.map((application) => (
                <TableRow key={application.id}>
                  <TableCell className="whitespace-nowrap font-semibold text-fg">
                    {application.candidate}
                  </TableCell>
                  <TableCell className="text-fg">{application.role}</TableCell>
                  <TableCell className="text-fg-muted">
                    {application.sector}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-fg-muted">
                    {application.applied}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <StatusBadge status={application.status} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {application.assignee === VIEWER_ASSIGNED_LABEL ? (
                      // A Viewer learns only that someone owns it, never who: no initials avatar.
                      <span className="text-fg">{VIEWER_ASSIGNED_LABEL}</span>
                    ) : application.assignee ? (
                      <span className="flex items-center gap-2">
                        <Avatar
                          initials={initialsFor(application.assignee)}
                          size="sm"
                        />
                        <span className="text-fg">{application.assignee}</span>
                      </span>
                    ) : (
                      <span className="text-fg-muted">Unassigned</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </section>
  );
}

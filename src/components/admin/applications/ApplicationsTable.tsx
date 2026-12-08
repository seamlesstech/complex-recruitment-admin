"use client";

import type { MouseEvent } from "react";
import { RecordLink } from "@/components/admin/RecordLink";
import { useCurrentUser } from "@/components/admin/CurrentUserProvider";
import { canOpenRecordDetail } from "@/lib/permissions/staff";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { OwnerDisplay } from "@/components/admin/OwnerDisplay";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/admin/table";
import type { CandidateApplication } from "@/lib/domain/types";

/** Elements that should handle their own clicks instead of triggering row navigation. */
const INTERACTIVE_SELECTOR = "a, button, input, select, textarea";

export function ApplicationsTable({
  applications,
}: {
  applications: CandidateApplication[];
}) {
  const router = useRouter();
  // Phase 5D: a Viewer has no detail pages, so their rows are plain (no link, arrow, hover or pointer).
  const { role } = useCurrentUser();
  const linkRows = canOpenRecordDetail(role);

  function openApplication(id: string) {
    router.push(`/applications/${id}`);
  }

  function handleRowClick(
    event: MouseEvent<HTMLTableRowElement>,
    id: string,
  ) {
    // Let nested interactive elements (the candidate link today, any
    // future in-row controls) handle their own click instead of double-firing.
    if ((event.target as HTMLElement).closest(INTERACTIVE_SELECTOR)) return;
    openApplication(id);
  }

  return (
    <div className="rounded-lg border border-surface-secondary bg-card p-4">
      <Table minWidthClassName="min-w-[840px]">
        <TableHead>
          <TableHeaderCell>Candidate</TableHeaderCell>
          <TableHeaderCell>Applied for</TableHeaderCell>
          <TableHeaderCell className="whitespace-nowrap">
            Applied
          </TableHeaderCell>
          <TableHeaderCell>Owner</TableHeaderCell>
          <TableHeaderCell>Status</TableHeaderCell>
          {linkRows ? (
            <TableHeaderCell className="w-8">
              <span className="sr-only">Open</span>
            </TableHeaderCell>
          ) : null}
        </TableHead>
        <TableBody>
          {applications.map((application) => (
            <TableRow
              key={application.id}
              onClick={linkRows ? (event) => handleRowClick(event, application.id) : undefined}
              className={linkRows ? "group cursor-pointer" : undefined}
              interactive={linkRows}
            >
              <TableCell className="whitespace-nowrap">
                <div className="flex items-center gap-2">
                  {application.unread ? (
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-complex-red"
                      aria-hidden="true"
                    />
                  ) : (
                    <span className="w-1.5 shrink-0" aria-hidden="true" />
                  )}
                  <RecordLink
                    href={`/applications/${application.id}`}
                    enabled={linkRows}
                    className="flex flex-col"
                  >
                    <span
                      className={`text-fg group-hover:text-complex-red ${
                        application.unread ? "font-semibold" : "font-medium"
                      }`}
                    >
                      {application.candidateName}
                    </span>
                    <span className="text-xs text-fg-muted">
                      {application.reference}
                    </span>
                  </RecordLink>
                </div>
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <div className="flex flex-col">
                  <span className="text-fg">{application.jobTitle}</span>
                  <span className="text-xs text-fg-muted">
                    {application.client}
                  </span>
                </div>
              </TableCell>
              <TableCell className="whitespace-nowrap text-fg-muted">
                {application.appliedAt}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <OwnerDisplay owner={application.owner} />
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <StatusBadge status={application.status} />
              </TableCell>
              {linkRows ? (
                <TableCell className="whitespace-nowrap text-right">
                  <ChevronRight
                    size={16}
                    className="ml-auto text-fg-muted/60 transition-colors duration-150 group-hover:text-fg-muted"
                    aria-hidden="true"
                  />
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

"use client";

import type { MouseEvent } from "react";
import { RecordLink } from "@/components/admin/RecordLink";
import { useCurrentUser } from "@/components/admin/CurrentUserProvider";
import { canOpenRecordDetail } from "@/lib/permissions/staff";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { OwnerDisplay } from "@/components/admin/OwnerDisplay";
import { StatusBadge } from "@/components/admin/StatusBadge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/admin/table";
import type { Enquiry } from "@/lib/domain/types";

/** Elements that should handle their own clicks instead of triggering row navigation. */
const INTERACTIVE_SELECTOR = "a, button, input, select, textarea";

export function EnquiriesTable({ enquiries }: { enquiries: Enquiry[] }) {
  const router = useRouter();
  // Phase 5D: a Viewer has no detail pages, so their rows are plain (no link, arrow, hover or pointer).
  const { role } = useCurrentUser();
  const linkRows = canOpenRecordDetail(role);

  function handleRowClick(
    event: MouseEvent<HTMLTableRowElement>,
    id: string,
  ) {
    // Let nested interactive elements (the contact link today, any future
    // in-row controls) handle their own click instead of double-firing.
    if ((event.target as HTMLElement).closest(INTERACTIVE_SELECTOR)) return;
    router.push(`/enquiries/${id}`);
  }

  return (
    <div className="rounded-lg border border-surface-secondary bg-card p-4">
      <Table minWidthClassName="min-w-[1040px]">
        <TableHead>
          <TableHeaderCell>Contact</TableHeaderCell>
          <TableHeaderCell>Enquiry</TableHeaderCell>
          <TableHeaderCell>Type</TableHeaderCell>
          <TableHeaderCell className="whitespace-nowrap">
            Received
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
          {enquiries.map((enquiry) => (
            <TableRow
              key={enquiry.id}
              onClick={linkRows ? (event) => handleRowClick(event, enquiry.id) : undefined}
              className={linkRows ? "group cursor-pointer" : undefined}
              interactive={linkRows}
            >
              <TableCell className="whitespace-nowrap">
                <div className="flex items-center gap-2">
                  {enquiry.unread ? (
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-complex-red"
                      aria-hidden="true"
                    />
                  ) : (
                    <span className="w-1.5 shrink-0" aria-hidden="true" />
                  )}
                  <RecordLink
                    href={`/enquiries/${enquiry.id}`}
                    enabled={linkRows}
                    className="flex flex-col"
                  >
                    <span
                      className={`text-fg group-hover:text-complex-red ${
                        enquiry.unread ? "font-semibold" : "font-medium"
                      }`}
                    >
                      {enquiry.contactName}
                    </span>
                    <span className="text-xs text-fg-muted">
                      {enquiry.company ?? enquiry.reference}
                    </span>
                  </RecordLink>
                </div>
              </TableCell>
              <TableCell className="max-w-xs">
                <div className="flex flex-col">
                  <span className="text-fg">{enquiry.subject}</span>
                  <span className="truncate text-xs text-fg-muted">
                    {enquiry.message}
                  </span>
                </div>
              </TableCell>
              <TableCell className="whitespace-nowrap text-fg-muted">
                {enquiry.type}
              </TableCell>
              <TableCell className="whitespace-nowrap text-fg-muted">
                {enquiry.receivedAt}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <OwnerDisplay owner={enquiry.owner} />
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <StatusBadge status={enquiry.status} />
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

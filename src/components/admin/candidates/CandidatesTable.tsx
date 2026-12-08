"use client";

import type { MouseEvent } from "react";
import { RecordLink } from "@/components/admin/RecordLink";
import { useCurrentUser } from "@/components/admin/CurrentUserProvider";
import { canOpenRecordDetail } from "@/lib/permissions/staff";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { OwnerDisplay } from "@/components/admin/OwnerDisplay";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/admin/table";
import { AvailabilityBadge } from "./AvailabilityBadge";
import type { Candidate } from "@/lib/domain/types";

const emailLinkClass =
  "rounded text-fg outline-none transition-colors duration-150 hover:text-complex-red focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red";

const phoneLinkClass =
  "rounded text-xs text-fg-muted outline-none transition-colors duration-150 hover:text-complex-red focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red";

/** Elements that should handle their own clicks instead of triggering row navigation. */
const INTERACTIVE_SELECTOR = "a, button, input, select, textarea";

export function CandidatesTable({ candidates }: { candidates: Candidate[] }) {
  const router = useRouter();
  // Phase 5D: a Viewer has no detail pages, so their rows are plain (no link, arrow, hover or pointer).
  const { role } = useCurrentUser();
  const linkRows = canOpenRecordDetail(role);

  function handleRowClick(
    event: MouseEvent<HTMLTableRowElement>,
    id: string,
  ) {
    // Let nested interactive elements (the candidate link, email/phone
    // links) handle their own click instead of double-firing.
    if ((event.target as HTMLElement).closest(INTERACTIVE_SELECTOR)) return;
    router.push(`/candidates/${id}`);
  }

  return (
    <div className="rounded-lg border border-surface-secondary bg-card p-4">
      <Table minWidthClassName="min-w-[980px]">
        <TableHead>
          <TableHeaderCell>Candidate</TableHeaderCell>
          <TableHeaderCell>Contact</TableHeaderCell>
          <TableHeaderCell>Sector</TableHeaderCell>
          <TableHeaderCell>Location</TableHeaderCell>
          <TableHeaderCell>Owner</TableHeaderCell>
          <TableHeaderCell className="whitespace-nowrap">
            Applications
          </TableHeaderCell>
          <TableHeaderCell>Availability</TableHeaderCell>
          <TableHeaderCell className="whitespace-nowrap">
            Last activity
          </TableHeaderCell>
          {linkRows ? (
            <TableHeaderCell className="w-8">
              <span className="sr-only">Open</span>
            </TableHeaderCell>
          ) : null}
        </TableHead>
        <TableBody>
          {candidates.map((candidate) => (
            <TableRow
              key={candidate.id}
              onClick={linkRows ? (event) => handleRowClick(event, candidate.id) : undefined}
              className={linkRows ? "group cursor-pointer" : undefined}
              interactive={linkRows}
            >
              <TableCell className="whitespace-nowrap">
                <RecordLink
                  href={`/candidates/${candidate.id}`}
                  enabled={linkRows}
                  className="flex flex-col"
                >
                  <span className="font-medium text-fg group-hover:text-complex-red">
                    {candidate.name}
                  </span>
                  <span className="text-xs text-fg-muted">
                    {candidate.reference}
                  </span>
                </RecordLink>
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {/* A Viewer's projection carries no contact details (blank here): show a dash, never an empty link. */}
                {candidate.email || candidate.phone ? (
                  <div className="flex flex-col">
                    {candidate.email ? (
                      <a
                        href={`mailto:${candidate.email}`}
                        className={emailLinkClass}
                      >
                        {candidate.email}
                      </a>
                    ) : null}
                    {candidate.phone ? (
                      <a
                        href={`tel:${candidate.phone.replace(/\s+/g, "")}`}
                        className={phoneLinkClass}
                      >
                        {candidate.phone}
                      </a>
                    ) : null}
                  </div>
                ) : (
                  <span className="text-fg-muted">—</span>
                )}
              </TableCell>
              <TableCell className="whitespace-nowrap text-fg-muted">
                {candidate.sector}
              </TableCell>
              <TableCell className="whitespace-nowrap text-fg-muted">
                {candidate.location || "—"}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <OwnerDisplay owner={candidate.owner} />
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <span
                  className={
                    candidate.applicationCount === 0
                      ? "text-fg-muted"
                      : "font-medium text-fg"
                  }
                >
                  {candidate.applicationCount}
                </span>
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <AvailabilityBadge availability={candidate.availability} />
              </TableCell>
              <TableCell className="whitespace-nowrap text-fg-muted">
                {candidate.lastActivityAt}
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

"use client";

import { useState } from "react";
import {
  SummaryFilters,
  type SummaryFilterItem,
} from "@/components/admin/SummaryFilters";
import { EmptyState } from "@/components/admin/EmptyState";
import { EnquiriesToolbar } from "@/components/admin/enquiries/EnquiriesToolbar";
import { EnquiriesTable } from "@/components/admin/enquiries/EnquiriesTable";
import type { OptionItem } from "@/lib/enquiries/types";
import type { Enquiry, EnquiryStatus } from "@/lib/domain/types";
import {
  defaultOwnerFilter,
  matchesOwnerFilter,
  ownerFilterOptions,
  type OwnerFilterMode,
} from "@/lib/lists/owner-filter";
import { isOperationalRole } from "@/lib/permissions/staff";
import { useCurrentUser } from "@/components/admin/CurrentUserProvider";

type EnquiriesStatusFilter = "All" | EnquiryStatus;

const DEFAULT_STATUS_SELECT = "All statuses";
const DEFAULT_TYPE = "All types";

interface EnquiriesPageClientProps {
  enquiries: Enquiry[];
  ownerOptions: OptionItem[];
}

/**
 * Same MVP filtering approach as the other live list screens: the server
 * component fetches every non-archived enquiry once; summary counts,
 * filters, search and reset all run client-side over that live array.
 */
export function EnquiriesPageClient({
  enquiries,
  ownerOptions,
}: EnquiriesPageClientProps) {
  const { role } = useCurrentUser();
  // Phase 5D: a Viewer filters by assignment only (their projections never say who owns a record).
  const ownerMode: OwnerFilterMode = isOperationalRole(role) ? "named" : "assignment";
  const defaultOwner = defaultOwnerFilter(ownerMode);
  const [statusFilter, setStatusFilter] =
    useState<EnquiriesStatusFilter>("All");
  const [typeFilter, setTypeFilter] = useState(DEFAULT_TYPE);
  const [ownerFilter, setOwnerFilter] = useState(defaultOwner);
  const [search, setSearch] = useState("");

  const summaryCounts = {
    all: enquiries.length,
    new: enquiries.filter((e) => e.status === "New").length,
    inReview: enquiries.filter((e) => e.status === "In Review").length,
    responded: enquiries.filter((e) => e.status === "Responded").length,
    converted: enquiries.filter((e) => e.status === "Converted").length,
  };

  const summaryItems: SummaryFilterItem<EnquiriesStatusFilter>[] = [
    { value: "All", label: "All", count: summaryCounts.all },
    {
      value: "New",
      label: "New",
      count: summaryCounts.new,
      flag: summaryCounts.new > 0,
    },
    {
      value: "In Review",
      label: "In Review",
      count: summaryCounts.inReview,
    },
    {
      value: "Responded",
      label: "Responded",
      count: summaryCounts.responded,
    },
    {
      value: "Converted",
      label: "Converted",
      count: summaryCounts.converted,
    },
  ];

  const filteredEnquiries = enquiries.filter((enquiry) => {
    if (statusFilter !== "All" && enquiry.status !== statusFilter) {
      return false;
    }

    if (typeFilter !== DEFAULT_TYPE && enquiry.type !== typeFilter) {
      return false;
    }

    if (!matchesOwnerFilter(ownerMode, ownerFilter, enquiry.owner)) return false;

    if (search.trim()) {
      const query = search.trim().toLowerCase();
      const haystack = `${enquiry.contactName} ${enquiry.company ?? ""} ${enquiry.reference} ${enquiry.email} ${enquiry.subject} ${enquiry.message}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    return true;
  });

  const statusSelectValue =
    statusFilter === "All" ? DEFAULT_STATUS_SELECT : statusFilter;

  function handleStatusSelectChange(value: string) {
    setStatusFilter(
      value === DEFAULT_STATUS_SELECT
        ? "All"
        : (value as EnquiriesStatusFilter),
    );
  }

  const hasActiveFilters =
    search.trim() !== "" ||
    statusFilter !== "All" ||
    typeFilter !== DEFAULT_TYPE ||
    ownerFilter !== defaultOwner;

  function handleReset() {
    setStatusFilter("All");
    setTypeFilter(DEFAULT_TYPE);
    setOwnerFilter(defaultOwner);
    setSearch("");
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">
          Enquiries
        </h1>
        <p className="text-sm text-fg-muted">
          {isOperationalRole(role)
            ? "Review and manage inbound enquiries across Complex Recruitment."
            : // Phase 5D: Viewers can only read these lists, so the description says so.
              "A read-only view of inbound enquiries to Complex Recruitment and their status."}
        </p>
      </div>

      <SummaryFilters
        items={summaryItems}
        active={statusFilter}
        onChange={setStatusFilter}
      />

      <EnquiriesToolbar
        search={search}
        onSearchChange={setSearch}
        statusValue={statusSelectValue}
        onStatusChange={handleStatusSelectChange}
        typeValue={typeFilter}
        onTypeChange={setTypeFilter}
        ownerValue={ownerFilter}
        onOwnerChange={setOwnerFilter}
        resultCount={filteredEnquiries.length}
        hasActiveFilters={hasActiveFilters}
        onReset={handleReset}
        ownerFilterOptions={ownerFilterOptions(ownerMode, ownerOptions)}
      />

      {filteredEnquiries.length > 0 ? (
        <EnquiriesTable enquiries={filteredEnquiries} />
      ) : (
        <EmptyState
          title="No enquiries found"
          message="Try adjusting your search or filters."
          onReset={handleReset}
        />
      )}
    </div>
  );
}

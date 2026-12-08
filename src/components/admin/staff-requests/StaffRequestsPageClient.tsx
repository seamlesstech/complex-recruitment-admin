"use client";

import { useState } from "react";
import {
  SummaryFilters,
  type SummaryFilterItem,
} from "@/components/admin/SummaryFilters";
import { EmptyState } from "@/components/admin/EmptyState";
import { StaffRequestsToolbar } from "@/components/admin/staff-requests/StaffRequestsToolbar";
import { StaffRequestsTable } from "@/components/admin/staff-requests/StaffRequestsTable";
import type { OptionItem } from "@/lib/staff-requests/types";
import type { StaffRequest, StaffRequestStatus } from "@/lib/domain/types";
import {
  defaultOwnerFilter,
  matchesOwnerFilter,
  ownerFilterOptions,
  type OwnerFilterMode,
} from "@/lib/lists/owner-filter";
import { isOperationalRole } from "@/lib/permissions/staff";
import { useCurrentUser } from "@/components/admin/CurrentUserProvider";

type StaffRequestsStatusFilter = "All" | StaffRequestStatus;

const DEFAULT_STATUS_SELECT = "All statuses";
const DEFAULT_SECTOR = "All sectors";

interface StaffRequestsPageClientProps {
  staffRequests: StaffRequest[];
  ownerOptions: OptionItem[];
  sectorOptions: OptionItem[];
}

/**
 * Same MVP filtering approach as Jobs/Candidates/Applications: the server
 * component fetches every non-archived staff request once; summary counts,
 * filters, search and reset all run client-side over that live array.
 */
export function StaffRequestsPageClient({
  staffRequests,
  ownerOptions,
  sectorOptions,
}: StaffRequestsPageClientProps) {
  const { role } = useCurrentUser();
  // Phase 5D: a Viewer filters by assignment only (their projections never say who owns a record).
  const ownerMode: OwnerFilterMode = isOperationalRole(role) ? "named" : "assignment";
  const defaultOwner = defaultOwnerFilter(ownerMode);
  const [statusFilter, setStatusFilter] =
    useState<StaffRequestsStatusFilter>("All");
  const [ownerFilter, setOwnerFilter] = useState(defaultOwner);
  const [sectorFilter, setSectorFilter] = useState(DEFAULT_SECTOR);
  const [search, setSearch] = useState("");

  const summaryCounts = {
    all: staffRequests.length,
    new: staffRequests.filter((r) => r.status === "New").length,
    sourcing: staffRequests.filter((r) => r.status === "Sourcing").length,
    partiallyFilled: staffRequests.filter((r) => r.status === "Partially Filled").length,
    filled: staffRequests.filter((r) => r.status === "Filled").length,
  };

  const summaryItems: SummaryFilterItem<StaffRequestsStatusFilter>[] = [
    { value: "All", label: "All", count: summaryCounts.all },
    {
      value: "New",
      label: "New",
      count: summaryCounts.new,
      flag: summaryCounts.new > 0,
    },
    {
      value: "Sourcing",
      label: "Sourcing",
      count: summaryCounts.sourcing,
    },
    {
      value: "Partially Filled",
      label: "Partially Filled",
      count: summaryCounts.partiallyFilled,
    },
    {
      value: "Filled",
      label: "Filled",
      count: summaryCounts.filled,
    },
  ];

  const filteredRequests = staffRequests.filter((request) => {
    if (statusFilter !== "All" && request.status !== statusFilter) {
      return false;
    }

    if (!matchesOwnerFilter(ownerMode, ownerFilter, request.owner)) return false;

    if (sectorFilter !== DEFAULT_SECTOR && request.sector !== sectorFilter) {
      return false;
    }

    if (search.trim()) {
      const query = search.trim().toLowerCase();
      const haystack = `${request.client} ${request.reference} ${request.requirementTitle} ${request.location} ${request.sector}`.toLowerCase();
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
        : (value as StaffRequestsStatusFilter),
    );
  }

  const hasActiveFilters =
    search.trim() !== "" ||
    statusFilter !== "All" ||
    ownerFilter !== defaultOwner ||
    sectorFilter !== DEFAULT_SECTOR;

  function handleReset() {
    setStatusFilter("All");
    setOwnerFilter(defaultOwner);
    setSectorFilter(DEFAULT_SECTOR);
    setSearch("");
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">
          Staff requests
        </h1>
        <p className="text-sm text-fg-muted">
          {isOperationalRole(role)
            ? "Manage employer staffing requirements, ownership and fulfilment."
            : // Phase 5D: Viewers can only read these lists, so the description says so.
              "A read-only view of employer staffing requests, their status and whether each one is assigned."}
        </p>
      </div>

      <SummaryFilters
        items={summaryItems}
        active={statusFilter}
        onChange={setStatusFilter}
      />

      <StaffRequestsToolbar
        search={search}
        onSearchChange={setSearch}
        statusValue={statusSelectValue}
        onStatusChange={handleStatusSelectChange}
        ownerValue={ownerFilter}
        onOwnerChange={setOwnerFilter}
        sectorValue={sectorFilter}
        onSectorChange={setSectorFilter}
        resultCount={filteredRequests.length}
        hasActiveFilters={hasActiveFilters}
        onReset={handleReset}
        ownerFilterOptions={ownerFilterOptions(ownerMode, ownerOptions)}
        sectorOptions={sectorOptions}
      />

      {filteredRequests.length > 0 ? (
        <StaffRequestsTable requests={filteredRequests} />
      ) : (
        <EmptyState
          title="No staff requests found"
          message="Try adjusting your search or filters."
          onReset={handleReset}
        />
      )}
    </div>
  );
}

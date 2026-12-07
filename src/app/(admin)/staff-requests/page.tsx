import { getStaffRequests } from "@/lib/staff-requests/queries";
import { getAssignableOwnerOptions, getSectorOptions } from "@/lib/lookups/queries";
import { StaffRequestsPageClient } from "@/components/admin/staff-requests/StaffRequestsPageClient";

export default async function StaffRequestsPage() {
  const [staffRequests, ownerOptions, sectorOptions] = await Promise.all([
    getStaffRequests(),
    getAssignableOwnerOptions(),
    getSectorOptions(),
  ]);

  return (
    <StaffRequestsPageClient
      staffRequests={staffRequests}
      ownerOptions={ownerOptions}
      sectorOptions={sectorOptions}
    />
  );
}

import { requireActiveProfile } from "@/lib/auth/profile";
import { getStaffRequests } from "@/lib/staff-requests/queries";
import { getSectorOptions, ownerOptionsFor } from "@/lib/lookups/queries";
import { StaffRequestsPageClient } from "@/components/admin/staff-requests/StaffRequestsPageClient";

export default async function StaffRequestsPage() {
  const profile = await requireActiveProfile();
  const [staffRequests, ownerOptions, sectorOptions] = await Promise.all([
    getStaffRequests(),
    ownerOptionsFor(profile.role),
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

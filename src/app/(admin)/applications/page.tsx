import { getApplications } from "@/lib/applications/queries";
import { getAssignableOwnerOptions } from "@/lib/lookups/queries";
import { ApplicationsPageClient } from "@/components/admin/applications/ApplicationsPageClient";

export default async function ApplicationsPage() {
  const [applications, ownerOptions] = await Promise.all([
    getApplications(),
    getAssignableOwnerOptions(),
  ]);

  return (
    <ApplicationsPageClient
      applications={applications}
      ownerOptions={ownerOptions}
    />
  );
}

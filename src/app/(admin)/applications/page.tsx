import { requireActiveProfile } from "@/lib/auth/profile";
import { getApplications } from "@/lib/applications/queries";
import { ownerOptionsFor } from "@/lib/lookups/queries";
import { ApplicationsPageClient } from "@/components/admin/applications/ApplicationsPageClient";

export default async function ApplicationsPage() {
  const profile = await requireActiveProfile();
  const [applications, ownerOptions] = await Promise.all([
    getApplications(),
    ownerOptionsFor(profile.role),
  ]);

  return (
    <ApplicationsPageClient
      applications={applications}
      ownerOptions={ownerOptions}
    />
  );
}

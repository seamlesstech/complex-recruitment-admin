import { getJobs, getSectorOptions } from "@/lib/jobs/queries";
import { JobsPageClient } from "@/components/admin/jobs/JobsPageClient";
import { requireActiveProfile } from "@/lib/auth/profile";
import { canCreateRecord } from "@/lib/permissions/staff";
import { ownerOptionsFor } from "@/lib/lookups/queries";

export default async function JobsPage() {
  const profile = await requireActiveProfile();
  const [jobs, sectorOptions, ownerOptions] = await Promise.all([
    getJobs(),
    getSectorOptions(),
    ownerOptionsFor(profile.role),
  ]);

  return (
    <JobsPageClient
      jobs={jobs}
      sectorOptions={sectorOptions}
      ownerOptions={ownerOptions}
      canCreate={canCreateRecord(profile.role)}
    />
  );
}

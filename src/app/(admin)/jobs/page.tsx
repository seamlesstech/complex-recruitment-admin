import { getJobs, getAssignableOwnerOptions, getSectorOptions } from "@/lib/jobs/queries";
import { JobsPageClient } from "@/components/admin/jobs/JobsPageClient";
import { isViewerSession } from "@/lib/auth/viewer-access";

export default async function JobsPage() {
  const [jobs, sectorOptions, ownerOptions, viewer] = await Promise.all([
    getJobs(),
    getSectorOptions(),
    getAssignableOwnerOptions(),
    isViewerSession(),
  ]);

  return (
    <JobsPageClient
      jobs={jobs}
      sectorOptions={sectorOptions}
      ownerOptions={ownerOptions}
      canCreate={!viewer}
    />
  );
}

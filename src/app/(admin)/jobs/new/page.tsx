import { requireActiveProfile } from "@/lib/auth/profile";
import { getEmployerOptions, getAssignableOwnerOptions, getSectorOptions } from "@/lib/jobs/queries";
import { JobEditor } from "@/components/admin/jobs/editor/JobEditor";
import { initialJobDraft } from "@/lib/mock/job-editor";
import { RestrictedDetail } from "@/components/admin/RestrictedDetail";
import { isViewerSession } from "@/lib/auth/viewer-access";

export default async function NewJobPage() {
  // Phase 5C: a Viewer cannot create vacancies; nothing is loaded for them.
  if (await isViewerSession()) {
    return <RestrictedDetail subject="The vacancy editor" backHref="/jobs" backLabel="Back to jobs" />;
  }

  const [profile, sectorOptions, employerOptions, ownerOptions] = await Promise.all([
    requireActiveProfile(),
    getSectorOptions(),
    getEmployerOptions(),
    getAssignableOwnerOptions(),
  ]);

  return (
    <JobEditor
      mode="create"
      initialDraft={{
        ...initialJobDraft,
        // The creator defaults to owning their own new job.
        owner: profile.id,
      }}
      status="Draft"
      applicationsCount={0}
      createdBy={profile.displayName}
      sectorOptions={sectorOptions}
      initialEmployerOptions={employerOptions}
      ownerOptions={ownerOptions}
    />
  );
}

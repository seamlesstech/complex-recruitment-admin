import { requireActiveProfile } from "@/lib/auth/profile";
import { getEmployerOptions, getAssignableOwnerOptions, getSectorOptions } from "@/lib/jobs/queries";
import { JobEditor } from "@/components/admin/jobs/editor/JobEditor";
import { emptyJobDraft } from "@/lib/jobs/draft";
import { RestrictedDetail } from "@/components/admin/RestrictedDetail";
import { canCreateRecord } from "@/lib/permissions/staff";

export default async function NewJobPage() {
  // Phase 5C/5D: only roles that may create vacancies reach the editor (a Viewer, or any unknown role, is
  // refused before anything is loaded). The jobs insert policy enforces the same rule.
  const creator = await requireActiveProfile();
  if (!canCreateRecord(creator.role)) {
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
        ...emptyJobDraft,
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

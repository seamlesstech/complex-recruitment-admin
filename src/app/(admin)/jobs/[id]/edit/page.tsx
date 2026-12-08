import { JobEditor } from "@/components/admin/jobs/editor/JobEditor";
import { getEmployerOptions, getJobForEditor, getAssignableOwnerOptions, getSectorOptions } from "@/lib/jobs/queries";
import { RestrictedDetail } from "@/components/admin/RestrictedDetail";
import { isViewerSession } from "@/lib/auth/viewer-access";
import { RecordNotFound } from "@/components/admin/states/StatePanel";

export default async function EditJobPage({
  params,
}: PageProps<"/jobs/[id]/edit">) {
  const { id } = await params;

  // Phase 5C: a Viewer never reaches the vacancy queries (description, pay, contacts, internal fields).
  if (await isViewerSession()) {
    return <RestrictedDetail subject="A vacancy record" backHref="/jobs" backLabel="Back to jobs" />;
  }

  const [job, sectorOptions, employerOptions, ownerOptions] = await Promise.all([
    getJobForEditor(id),
    getSectorOptions(),
    getEmployerOptions(),
    getAssignableOwnerOptions(),
  ]);

  if (!job) {
    return <RecordNotFound noun="vacancy" backHref="/jobs" backLabel="Back to jobs" />;
  }

  return (
    // Phase 5D: keyed on the persisted owner so that after Assign to me / Release (or a reassignment
    // elsewhere) the editor remounts from the refreshed record instead of keeping stale local state.
    <JobEditor
      key={job.draft.owner || "unassigned"}
      mode="edit"
      jobId={id}
      initialDraft={job.draft}
      status={job.status}
      applicationsCount={job.applicationsCount}
      createdBy={job.createdBy}
      sectorOptions={sectorOptions}
      initialEmployerOptions={employerOptions}
      ownerOptions={ownerOptions}
    />
  );
}

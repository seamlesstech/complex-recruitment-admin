import { CandidateDetailView } from "@/components/admin/candidates/detail/CandidateDetailView";
import { RecordNotFound } from "@/components/admin/states/StatePanel";
import { getAssignableOwnerOptions, getCandidateForDetail } from "@/lib/candidates/queries";
import { RestrictedDetail } from "@/components/admin/RestrictedDetail";
import { isViewerSession } from "@/lib/auth/viewer-access";

export default async function CandidateDetailPage({
  params,
}: PageProps<"/candidates/[id]">) {
  const { id } = await params;

  // Phase 5C: a Viewer never reaches the record queries: nothing personal is fetched or rendered.
  if (await isViewerSession()) {
    return <RestrictedDetail subject="A candidate record" backHref="/candidates" backLabel="Back to candidates" />;
  }

  const [detail, ownerOptions] = await Promise.all([
    getCandidateForDetail(id),
    getAssignableOwnerOptions(),
  ]);

  if (!detail) {
    return <RecordNotFound noun="candidate" backHref="/candidates" backLabel="Back to candidates" />;
  }

  // Keyed on the owner so the form's local state starts again from the database after a claim, release
  // or reassignment (nothing stale is ever re-submitted).
  return <CandidateDetailView key={detail.ownerId ?? "unassigned"} detail={detail} ownerOptions={ownerOptions} />;
}

import { ApplicationDetailView } from "@/components/admin/applications/detail/ApplicationDetailView";
import { RecordNotFound } from "@/components/admin/states/StatePanel";
import { getApplicationForDetail } from "@/lib/applications/queries";
import { getAssignableOwnerOptions } from "@/lib/lookups/queries";
import { RestrictedDetail } from "@/components/admin/RestrictedDetail";
import { isViewerSession } from "@/lib/auth/viewer-access";

export default async function ApplicationDetailPage({
  params,
}: PageProps<"/applications/[id]">) {
  const { id } = await params;

  // Phase 5C: a Viewer never reaches the record queries: nothing personal is fetched or rendered.
  if (await isViewerSession()) {
    return <RestrictedDetail subject="An application" backHref="/applications" backLabel="Back to applications" />;
  }

  const [detail, ownerOptions] = await Promise.all([
    getApplicationForDetail(id),
    getAssignableOwnerOptions(),
  ]);

  if (!detail) {
    return <RecordNotFound noun="application" backHref="/applications" backLabel="Back to applications" />;
  }

  // Keyed on the owner so local form state restarts from the database after a claim, release or reassignment.
  return <ApplicationDetailView key={detail.ownerId ?? "unassigned"} detail={detail} ownerOptions={ownerOptions} />;
}

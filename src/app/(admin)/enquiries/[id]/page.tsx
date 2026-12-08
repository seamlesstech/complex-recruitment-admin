import { EnquiryDetailView } from "@/components/admin/enquiries/detail/EnquiryDetailView";
import { RecordNotFound } from "@/components/admin/states/StatePanel";
import { getEnquiryForDetail } from "@/lib/enquiries/queries";
import { getAssignableOwnerOptions } from "@/lib/lookups/queries";
import { RestrictedDetail } from "@/components/admin/RestrictedDetail";
import { isViewerSession } from "@/lib/auth/viewer-access";

export default async function EnquiryDetailPage({
  params,
}: PageProps<"/enquiries/[id]">) {
  const { id } = await params;

  // Phase 5C: a Viewer never reaches the record queries: nothing personal is fetched or rendered.
  if (await isViewerSession()) {
    return <RestrictedDetail subject="An enquiry" backHref="/enquiries" backLabel="Back to enquiries" />;
  }

  const [detail, ownerOptions] = await Promise.all([
    getEnquiryForDetail(id),
    getAssignableOwnerOptions(),
  ]);

  if (!detail) {
    return <RecordNotFound noun="enquiry" backHref="/enquiries" backLabel="Back to enquiries" />;
  }

  // Keyed on the owner so local form state restarts from the database after a claim, release or reassignment.
  return <EnquiryDetailView key={detail.ownerId ?? "unassigned"} detail={detail} ownerOptions={ownerOptions} />;
}

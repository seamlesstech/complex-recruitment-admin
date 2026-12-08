import { StaffRequestDetailView } from "@/components/admin/staff-requests/detail/StaffRequestDetailView";
import { RecordNotFound } from "@/components/admin/states/StatePanel";
import { getStaffRequestForDetail } from "@/lib/staff-requests/queries";
import { getAssignableOwnerOptions } from "@/lib/lookups/queries";
import { RestrictedDetail } from "@/components/admin/RestrictedDetail";
import { isViewerSession } from "@/lib/auth/viewer-access";

export default async function StaffRequestDetailPage({
  params,
}: PageProps<"/staff-requests/[id]">) {
  const { id } = await params;

  // Phase 5C: a Viewer never reaches the staff request queries (contacts, requirements, notes).
  if (await isViewerSession()) {
    return (
      <RestrictedDetail subject="A staff request record" backHref="/staff-requests" backLabel="Back to staff requests" />
    );
  }

  const [detail, ownerOptions] = await Promise.all([
    getStaffRequestForDetail(id),
    getAssignableOwnerOptions(),
  ]);

  if (!detail) {
    return <RecordNotFound noun="staff request" backHref="/staff-requests" backLabel="Back to staff requests" />;
  }

  // Keyed on the owner so local form state restarts from the database after a claim, release or reassignment.
  return <StaffRequestDetailView key={detail.ownerId ?? "unassigned"} detail={detail} ownerOptions={ownerOptions} />;
}

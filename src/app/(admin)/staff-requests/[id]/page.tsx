import Link from "next/link";
import { StaffRequestDetailView } from "@/components/admin/staff-requests/detail/StaffRequestDetailView";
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
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-surface-secondary bg-card px-6 py-20 text-center">
        <p className="text-sm font-semibold text-fg">
          Staff request not found
        </p>
        <p className="text-sm text-fg-muted">
          The staff request you&rsquo;re looking for could not be found.
        </p>
        <Link
          href="/staff-requests"
          className="mt-2 rounded text-sm font-medium text-complex-red outline-none transition-colors duration-150 hover:text-complex-red/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red"
        >
          Back to staff requests
        </Link>
      </div>
    );
  }

  return <StaffRequestDetailView detail={detail} ownerOptions={ownerOptions} />;
}

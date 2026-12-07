import Link from "next/link";
import { ApplicationDetailView } from "@/components/admin/applications/detail/ApplicationDetailView";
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
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-surface-secondary bg-card px-6 py-20 text-center">
        <p className="text-sm font-semibold text-fg">Application not found</p>
        <p className="text-sm text-fg-muted">
          The application you&rsquo;re looking for could not be found.
        </p>
        <Link
          href="/applications"
          className="mt-2 rounded text-sm font-medium text-complex-red outline-none transition-colors duration-150 hover:text-complex-red/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red"
        >
          Back to applications
        </Link>
      </div>
    );
  }

  return <ApplicationDetailView detail={detail} ownerOptions={ownerOptions} />;
}

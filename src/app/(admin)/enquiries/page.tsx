import { getEnquiries } from "@/lib/enquiries/queries";
import { getAssignableOwnerOptions } from "@/lib/lookups/queries";
import { EnquiriesPageClient } from "@/components/admin/enquiries/EnquiriesPageClient";

export default async function EnquiriesPage() {
  const [enquiries, ownerOptions] = await Promise.all([
    getEnquiries(),
    getAssignableOwnerOptions(),
  ]);

  return (
    <EnquiriesPageClient enquiries={enquiries} ownerOptions={ownerOptions} />
  );
}

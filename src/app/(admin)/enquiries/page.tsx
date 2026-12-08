import { requireActiveProfile } from "@/lib/auth/profile";
import { getEnquiries } from "@/lib/enquiries/queries";
import { ownerOptionsFor } from "@/lib/lookups/queries";
import { EnquiriesPageClient } from "@/components/admin/enquiries/EnquiriesPageClient";

export default async function EnquiriesPage() {
  const profile = await requireActiveProfile();
  const [enquiries, ownerOptions] = await Promise.all([
    getEnquiries(),
    ownerOptionsFor(profile.role),
  ]);

  return (
    <EnquiriesPageClient enquiries={enquiries} ownerOptions={ownerOptions} />
  );
}

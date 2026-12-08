import { requireActiveProfile } from "@/lib/auth/profile";
import { getCandidates, getSectorOptions } from "@/lib/candidates/queries";
import { ownerOptionsFor } from "@/lib/lookups/queries";
import { CandidatesPageClient } from "@/components/admin/candidates/CandidatesPageClient";

export default async function CandidatesPage() {
  const profile = await requireActiveProfile();
  const [candidates, sectorOptions, ownerOptions] = await Promise.all([
    getCandidates(),
    getSectorOptions(),
    ownerOptionsFor(profile.role),
  ]);

  return (
    <CandidatesPageClient
      candidates={candidates}
      sectorOptions={sectorOptions}
      ownerOptions={ownerOptions}
    />
  );
}

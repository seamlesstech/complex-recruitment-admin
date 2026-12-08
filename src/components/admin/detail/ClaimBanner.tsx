"use client";

import { AlertCircle, UserPlus } from "lucide-react";
import { recordNoun, type OwnedModule, type RecordAccess } from "@/lib/permissions/staff";
import { useOwnershipAction } from "./useOwnershipAction";

/**
 * Phase 5D claim-first: an unassigned record a Recruiter may take opens read-only, led by this banner.
 * Ordinary editing and Save appear only after the server has confirmed the claim and the page has been
 * re-read. Renders nothing for anyone who cannot claim (administrators, owners, Viewers, claim-blocked).
 */
export function ClaimBanner({
  module,
  recordId,
  access,
}: {
  module: OwnedModule;
  recordId: string;
  access: RecordAccess;
}) {
  const { pending, error, run } = useOwnershipAction(module, recordId);
  if (!access.canClaim) return null;
  const noun = recordNoun(module);

  return (
    <section
      aria-labelledby="claim-banner-title"
      data-testid="claim-banner"
      className="flex flex-col gap-3 rounded-lg border border-surface-secondary bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-3">
        <UserPlus size={18} className="mt-0.5 shrink-0 text-fg-muted" aria-hidden="true" />
        <div className="flex flex-col gap-0.5">
          <h2 id="claim-banner-title" className="text-sm font-semibold text-fg">
            {`Unassigned ${noun}`}
          </h2>
          <p className="text-sm text-fg-muted">{access.explanation}</p>
          {error ? (
            <p role="alert" className="mt-1 flex items-start gap-1.5 text-xs font-medium text-complex-red">
              <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </p>
          ) : null}
        </div>
      </div>
      <button
        type="button"
        onClick={() => void run("claim")}
        disabled={pending !== null}
        aria-busy={pending === "claim"}
        className="flex h-9 shrink-0 items-center justify-center rounded-md bg-complex-red px-4 text-sm font-medium text-white outline-none transition-colors duration-150 hover:bg-complex-red/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending === "claim" ? "Assigning…" : "Assign to me"}
      </button>
    </section>
  );
}

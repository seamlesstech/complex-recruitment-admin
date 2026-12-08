"use client";

import { useState } from "react";
import { AlertCircle } from "lucide-react";
import { FormField } from "@/components/admin/forms/FormField";
import { SelectInput } from "@/components/admin/forms/SelectInput";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useCurrentUser } from "@/components/admin/CurrentUserProvider";
import {
  describeOwner,
  recordNoun,
  type OwnedModule,
  type RecordAccess,
} from "@/lib/permissions/staff";
import { useOwnershipAction } from "./useOwnershipAction";

interface OwnerOption {
  id: string;
  name: string;
}

interface OwnershipFieldProps {
  module: OwnedModule;
  recordId: string;
  access: RecordAccess;
  /** The persisted owner from the server. Never a local draft: what is shown is what the database holds. */
  ownerId: string | null;
  ownerName: string | null;
  label: string;
  selectId: string;
  /** Administrators only: the unsaved owner choice in the record's form, saved with "Save changes". */
  draftOwnerId?: string;
  onDraftOwnerChange?: (ownerId: string) => void;
  ownerOptions?: OwnerOption[];
}

const buttonBase =
  "flex h-9 items-center justify-center rounded-md px-3 text-sm font-medium outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red disabled:cursor-not-allowed disabled:opacity-60";

/**
 * Phase 5D: who owns a record, and the ownership actions this user may take on it.
 *
 *   administrators      the existing owner select (assign, reassign, unassign), saved with the record;
 *   Recruiter, own      "Release" (confirmed first: it can remove their access to the record's CVs);
 *   Recruiter, eligible "Unassigned": the claim itself is the ClaimBanner at the top of the record;
 *   anything else       the owner, read-only, and why.
 *
 * Nothing is optimistic (see useOwnershipAction): the owner shown always comes from the server, and the
 * page is re-read from the database after a release, so CV and note access change only once it agrees.
 */
export function OwnershipField({
  module,
  recordId,
  access,
  ownerId,
  ownerName,
  label,
  selectId,
  draftOwnerId = "",
  onDraftOwnerChange,
  ownerOptions = [],
}: OwnershipFieldProps) {
  const currentUser = useCurrentUser();
  const { pending, error, run } = useOwnershipAction(module, recordId);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const noun = recordNoun(module);

  if (access.canReassign && onDraftOwnerChange) {
    return (
      <FormField label={label} htmlFor={selectId}>
        <SelectInput id={selectId} value={draftOwnerId} onChange={(event) => onDraftOwnerChange(event.target.value)}>
          <option value="">Unassigned</option>
          {ownerOptions.map((option) => (
            <option key={option.id} value={option.id}>
              {option.id === currentUser.id ? `${option.name} (you)` : option.name}
            </option>
          ))}
        </SelectInput>
      </FormField>
    );
  }

  const ownerLabel = describeOwner(currentUser, ownerId, ownerName);

  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-fg">{label}</span>
      <p className="text-sm text-fg" data-testid="owner-display">
        {ownerId === currentUser.id ? "Assigned to you" : ownerLabel}
      </p>

      {access.canClaim ? (
        <p className="text-xs text-fg-muted">Use Assign to me at the top of this {noun} to take it.</p>
      ) : access.explanation ? (
        <p className="text-xs text-fg-muted">{access.explanation}</p>
      ) : null}

      {access.state === "owner" ? (
        access.canRelease ? (
          <button
            type="button"
            onClick={() => setConfirmRelease(true)}
            disabled={pending !== null}
            className={`${buttonBase} border border-surface-secondary bg-card text-fg hover:border-contrast hover:bg-hover`}
          >
            {pending === "release" ? "Releasing…" : "Release"}
          </button>
        ) : access.releaseBlockedReason ? (
          <p className="text-xs text-fg-muted">{access.releaseBlockedReason}</p>
        ) : null
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-red-line bg-red-tint px-3 py-2 text-xs font-medium text-complex-red"
        >
          <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {confirmRelease ? (
        <ConfirmDialog
          title={`Release this ${noun}?`}
          description={
            module === "candidates" || module === "applications"
              ? "It returns to the unassigned queue for the team. You lose access to its documents until it is assigned to you again."
              : "It returns to the unassigned queue for the team, where anyone eligible can take it."
          }
          confirmLabel="Release"
          destructive={false}
          isConfirming={pending === "release"}
          onConfirm={async () => {
            await run("release");
            setConfirmRelease(false);
          }}
          onCancel={() => setConfirmRelease(false)}
        />
      ) : null}
    </div>
  );
}

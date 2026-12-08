import type { ReactNode } from "react";
import { AlertCircle, Info } from "lucide-react";
import { FormField } from "@/components/admin/forms/FormField";
import { SelectInput } from "@/components/admin/forms/SelectInput";
import type { CandidateAvailability } from "@/lib/domain/types";

const availabilityOptions: CandidateAvailability[] = [
  "Available",
  "Working",
  "Unavailable",
  "Inactive",
];

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-fg-muted">{label}</span>
      <span className="font-medium text-fg">{value}</span>
    </div>
  );
}

interface CandidateDetailSidebarProps {
  availability: CandidateAvailability;
  onAvailabilityChange: (availability: CandidateAvailability) => void;
  /** The ownership block (OwnershipField): select for administrators, claim/release or read-only otherwise. */
  ownership: ReactNode;
  /** Phase 5D: false renders the record read-only (no editable controls, no Save). */
  canEdit: boolean;
  candidateReference: string;
  registeredLabel: string;
  applicationCount: number;
  sector: string;
  location: string;
  showSaveFeedback: boolean;
  saveError: string | null;
  isSaving: boolean;
  onSave: () => void;
}

export function CandidateDetailSidebar({
  availability,
  onAvailabilityChange,
  ownership,
  canEdit,
  candidateReference,
  registeredLabel,
  applicationCount,
  sector,
  location,
  showSaveFeedback,
  saveError,
  isSaving,
  onSave,
}: CandidateDetailSidebarProps) {
  return (
    <aside className="flex flex-col gap-5 rounded-lg border border-surface-secondary bg-card p-5 xl:sticky xl:top-[76px]">
      {canEdit ? (
        <FormField label="Availability" htmlFor="candidate-availability">
          <SelectInput
            id="candidate-availability"
            value={availability}
            onChange={(event) =>
              onAvailabilityChange(event.target.value as CandidateAvailability)
            }
          >
            {availabilityOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </SelectInput>
        </FormField>
      ) : (
        <SummaryRow label="Availability" value={availability} />
      )}

      <div className="flex flex-col gap-1.5 border-t border-surface-secondary pt-5">{ownership}</div>

      <div className="flex flex-col gap-2 border-t border-surface-secondary pt-5">
        <span className="mb-1 text-sm font-medium text-fg">
          Candidate summary
        </span>
        <SummaryRow label="Candidate" value={candidateReference} />
        <SummaryRow label="Registered" value={registeredLabel} />
        <SummaryRow label="Applications" value={String(applicationCount)} />
        <SummaryRow label="Sector" value={sector} />
        <SummaryRow label="Location" value={location} />
      </div>

      {canEdit ? (
      <div className="flex flex-col gap-2 border-t border-surface-secondary pt-5">
        {saveError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-red-line bg-red-tint px-3 py-2 text-xs font-medium text-complex-red"
          >
            <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{saveError}</span>
          </div>
        ) : showSaveFeedback ? (
          <div className="flex items-start gap-2 rounded-md bg-surface px-3 py-2 text-xs text-fg-muted">
            <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>Changes saved.</span>
          </div>
        ) : null}

        <button
          type="button"
          onClick={onSave}
          disabled={isSaving}
          className="flex h-10 items-center justify-center rounded-md bg-complex-red text-sm font-medium text-white outline-none transition-colors duration-150 hover:bg-complex-red/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red disabled:cursor-not-allowed disabled:opacity-70"
        >
          {isSaving ? "Saving…" : "Save changes"}
        </button>
      </div>
      ) : null}
    </aside>
  );
}

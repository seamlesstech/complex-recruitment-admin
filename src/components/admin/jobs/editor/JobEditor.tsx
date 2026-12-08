"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft } from "lucide-react";
import { JobDetailsSection } from "./JobDetailsSection";
import { LocationSection } from "./LocationSection";
import { EmploymentPaySection } from "./EmploymentPaySection";
import { VacancyContentSection } from "./VacancyContentSection";
import { ApplicationSettingsSection } from "./ApplicationSettingsSection";
import { JobEditorSidebar } from "./JobEditorSidebar";
import { closeJobAction, createJobAction, reopenJobAction, updateJobAction } from "@/lib/jobs/actions";
import type { OptionItem } from "@/lib/jobs/types";
import { jobLifecycleDialogCopy, type JobLifecycleKind } from "@/lib/jobs/lifecycle-copy";
import {
  formatDateDisplay,
  type JobDraft,
  type JobDraftErrors,
} from "@/lib/jobs/draft";
import type { JobStatus } from "@/lib/domain/types";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { useCurrentUser } from "@/components/admin/CurrentUserProvider";
import { OwnershipField } from "@/components/admin/detail/OwnershipField";
import { ClaimBanner } from "@/components/admin/detail/ClaimBanner";
import { useRecordFreshness } from "@/components/admin/detail/useRecordFreshness";
import { FormField } from "@/components/admin/forms/FormField";
import { SelectInput } from "@/components/admin/forms/SelectInput";
import {
  canPublishVacancy,
  isAdministrator,
  ownerChoicesFor,
  resolveRecordAccess,
} from "@/lib/permissions/staff";

const feedbackCopy: Record<"publish" | "draft" | "save", string> = {
  publish: "Job published.",
  draft: "Draft saved.",
  save: "Job saved.",
};

function validateDraft(draft: JobDraft): JobDraftErrors {
  const errors: JobDraftErrors = {};
  if (!draft.title.trim()) errors.title = "Job title is required.";
  if (!draft.sector) errors.sector = "Select a sector.";
  if (!draft.client) errors.client = "Select a client.";
  if (!draft.location.trim()) errors.location = "Location is required.";
  if (!draft.employmentType) {
    errors.employmentType = "Select an employment type.";
  }
  return errors;
}

interface JobEditorProps {
  mode: "create" | "edit";
  jobId?: string;
  initialDraft: JobDraft;
  status: JobStatus;
  applicationsCount: number;
  createdBy: string;
  sectorOptions: OptionItem[];
  initialEmployerOptions: OptionItem[];
  ownerOptions: OptionItem[];
}

export function JobEditor({
  mode,
  jobId,
  initialDraft,
  status,
  applicationsCount,
  createdBy,
  sectorOptions,
  initialEmployerOptions,
  ownerOptions,
}: JobEditorProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const { refreshAfterFailure } = useRecordFreshness();
  const [draft, setDraft] = useState<JobDraft>(initialDraft);
  const [employerOptions, setEmployerOptions] = useState(initialEmployerOptions);
  const [showErrors, setShowErrors] = useState(false);
  const [feedback, setFeedback] = useState<"publish" | "draft" | "save" | null>(
    null,
  );
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmingLifecycle, setConfirmingLifecycle] = useState<JobLifecycleKind | null>(null);
  const [isLifecycleSubmitting, setIsLifecycleSubmitting] = useState(false);

  // Phase 5D: what this user may do with the vacancy, from the PERSISTED owner and publication state (the
  // edit page is keyed on the owner, so initialDraft is what the database holds). The database decides;
  // this only stops the editor offering what it would refuse.
  const currentUser = useCurrentUser();
  const ctx = { id: currentUser.id, role: currentUser.role };
  const persistedOwnerId = initialDraft.owner || null;
  const access =
    mode === "create"
      ? null
      : resolveRecordAccess(ctx, "jobs", {
          ownerId: persistedOwnerId,
          liveVacancy: status === "Open" && initialDraft.publishOnWebsite,
        });
  const canEdit = mode === "create" ? true : access!.canEdit;
  // Creating: publishing needs the new vacancy to be the creator's (or an administrator). Editing: the
  // persisted owner decides, because a Recruiter cannot change the owner through Save.
  const canPublish = canPublishVacancy(ctx, mode === "create" ? draft.owner || null : persistedOwnerId);
  const createOwnerChoices = ownerChoicesFor(ctx, ownerOptions);
  const ownerName = ownerOptions.find((option) => option.id === persistedOwnerId)?.name ?? null;

  const errors = showErrors ? validateDraft(draft) : {};
  const hasErrors = Object.keys(errors).length > 0;
  const isDraftStatus = status === "Draft";
  const primaryLabel = isDraftStatus ? "Publish job" : "Save changes";

  function handleChange<K extends keyof JobDraft>(
    key: K,
    value: JobDraft[K],
  ) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setFeedback(null);
    setSubmitError(null);
  }

  function handleEmployerCreated(employer: OptionItem) {
    setEmployerOptions((prev) => [...prev, employer].sort((a, b) => a.name.localeCompare(b.name)));
  }

  async function persist(targetStatus: JobStatus, feedbackKind: "publish" | "draft" | "save") {
    if (isSubmitting) return;
    setSubmitError(null);
    setIsSubmitting(true);
    const result =
      mode === "create"
        ? await createJobAction(draft, targetStatus)
        : await updateJobAction(jobId!, draft, targetStatus);
    setIsSubmitting(false);

    if (!result.ok) {
      setSubmitError(result.error);
      // Editing: a refusal usually means ownership or publication changed; re-read the vacancy.
      if (mode === "edit") refreshAfterFailure();
      return;
    }

    if (mode === "create") {
      showToast("success", "Job created.");
      router.push(`/jobs/${result.id}/edit`);
      return;
    }

    setFeedback(feedbackKind);
    showToast("success", feedbackCopy[feedbackKind]);
    router.refresh();
  }

  async function handleConfirmLifecycleAction() {
    if (!jobId || !confirmingLifecycle) return;
    setIsLifecycleSubmitting(true);
    const result =
      confirmingLifecycle === "close" ? await closeJobAction(jobId) : await reopenJobAction(jobId);
    setIsLifecycleSubmitting(false);
    setConfirmingLifecycle(null);

    if (!result.ok) {
      showToast("error", result.error);
      refreshAfterFailure();
      return;
    }
    showToast("success", jobLifecycleDialogCopy[confirmingLifecycle].successMessage);
    router.refresh();
  }

  function handlePrimary() {
    if (!canEdit || (isDraftStatus && !canPublish)) return;
    const validationErrors = validateDraft(draft);
    setShowErrors(true);
    if (Object.keys(validationErrors).length > 0) {
      setFeedback(null);
      return;
    }
    void persist(isDraftStatus ? "Open" : status, isDraftStatus ? "publish" : "save");
  }

  function handleSaveDraft() {
    if (!canEdit) return;
    const validationErrors = validateDraft(draft);
    setShowErrors(true);
    if (Object.keys(validationErrors).length > 0) {
      setFeedback(null);
      return;
    }
    void persist("Draft", "draft");
  }

  function handleCancel() {
    router.push("/jobs");
  }

  const headerTitle = mode === "create" ? "Create job" : canEdit ? "Edit job" : "View job";
  const headerDescription =
    mode === "create"
      ? "Create and prepare a vacancy for publication."
      : canEdit
        ? "Update vacancy details, ownership and publication settings."
        : access?.canClaim
          ? "You can read this vacancy now and edit it once it’s assigned to you."
          : access?.explanation ?? "You can view this vacancy, but not change it.";

  const ownership =
    mode === "create" ? (
      <FormField
        label="Assigned recruiter"
        htmlFor="job-owner"
        helper={isAdministrator(ctx.role) ? undefined : "You can create a vacancy for yourself or leave it unassigned."}
      >
        <SelectInput id="job-owner" value={draft.owner} onChange={(event) => handleChange("owner", event.target.value)}>
          <option value="">Unassigned</option>
          {createOwnerChoices.map((option) => (
            <option key={option.id} value={option.id}>
              {option.id === currentUser.id ? `${option.name} (you)` : option.name}
            </option>
          ))}
        </SelectInput>
      </FormField>
    ) : (
      <OwnershipField
        module="jobs"
        recordId={jobId!}
        access={access!}
        ownerId={persistedOwnerId}
        ownerName={ownerName}
        label="Assigned recruiter"
        selectId="job-owner"
        draftOwnerId={draft.owner}
        onDraftOwnerChange={(owner) => handleChange("owner", owner)}
        ownerOptions={ownerOptions}
      />
    );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <Link
          href="/jobs"
          className="flex w-fit items-center gap-1.5 rounded text-sm font-medium text-fg-muted outline-none transition-colors duration-150 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red"
        >
          <ArrowLeft size={16} />
          Jobs
        </Link>
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-fg">
            {headerTitle}
          </h1>
          <p className="text-sm text-fg-muted">{headerDescription}</p>
        </div>
      </div>

      {access && jobId ? <ClaimBanner module="jobs" recordId={jobId} access={access} /> : null}

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-6">
          {(showErrors && hasErrors) || submitError ? (
            <div className="flex items-center gap-2 rounded-md border border-red-line bg-red-tint px-4 py-3 text-sm font-medium text-complex-red">
              <AlertCircle size={16} className="shrink-0" />
              {submitError ??
                `Please complete the required fields before ${
                  isDraftStatus ? "publishing" : "saving"
                }.`}
            </div>
          ) : null}

          {/* Phase 5D: read-only for anyone who may not change this vacancy; nothing in it can submit. */}
          <fieldset disabled={!canEdit || isSubmitting} className="flex min-w-0 flex-col gap-6">
            <legend className="sr-only">Vacancy details</legend>
          <JobDetailsSection
            draft={draft}
            errors={errors}
            onChange={handleChange}
            sectorOptions={sectorOptions}
            employerOptions={employerOptions}
            onEmployerCreated={handleEmployerCreated}
          />
          <LocationSection
            draft={draft}
            errors={errors}
            onChange={handleChange}
          />
          <EmploymentPaySection
            draft={draft}
            errors={errors}
            onChange={handleChange}
          />
          <VacancyContentSection
            draft={draft}
            errors={errors}
            onChange={handleChange}
          />
          <ApplicationSettingsSection
            draft={draft}
            errors={errors}
            onChange={handleChange}
          />
          </fieldset>
        </div>

        <JobEditorSidebar
          reference={draft.reference}
          status={status}
          applicationsCount={applicationsCount}
          createdBy={createdBy}
          ownership={ownership}
          canEdit={canEdit}
          canPublish={canPublish}
          publishOnWebsite={draft.publishOnWebsite}
          onPublishToggle={(value) => handleChange("publishOnWebsite", value)}
          closingDate={formatDateDisplay(draft.closingDate)}
          feedback={feedback}
          primaryLabel={primaryLabel}
          showPrimary={!isDraftStatus || canPublish}
          onPrimary={handlePrimary}
          showSaveDraft={isDraftStatus}
          onSaveDraft={handleSaveDraft}
          onCancel={handleCancel}
          isSubmitting={isSubmitting}
          onCloseJob={() => setConfirmingLifecycle("close")}
          onReopenJob={() => setConfirmingLifecycle("reopen")}
        />
      </div>

      {confirmingLifecycle ? (
        <ConfirmDialog
          title={jobLifecycleDialogCopy[confirmingLifecycle].title}
          description={jobLifecycleDialogCopy[confirmingLifecycle].description}
          confirmLabel={jobLifecycleDialogCopy[confirmingLifecycle].confirmLabel}
          destructive={jobLifecycleDialogCopy[confirmingLifecycle].destructive}
          isConfirming={isLifecycleSubmitting}
          onConfirm={handleConfirmLifecycleAction}
          onCancel={() => setConfirmingLifecycle(null)}
        />
      ) : null}
    </div>
  );
}

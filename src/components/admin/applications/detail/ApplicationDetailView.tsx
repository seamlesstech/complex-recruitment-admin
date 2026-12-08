"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { CandidateSection } from "./CandidateSection";
import { ApplicationSection } from "./ApplicationSection";
import { DocumentsSection } from "@/components/admin/detail/DocumentsSection";
import { NotesSection } from "@/components/admin/detail/NotesSection";
import { ActivitySection } from "@/components/admin/detail/ActivitySection";
import { ApplicationDetailSidebar } from "./ApplicationDetailSidebar";
import {
  addApplicationNoteAction,
  updateApplicationDetailAction,
} from "@/lib/applications/actions";
import type { ApplicationDetailData, OptionItem } from "@/lib/applications/types";
import type { ApplicationStatus } from "@/lib/domain/types";
import { useToast } from "@/components/ui/Toast";
import { OwnershipField } from "@/components/admin/detail/OwnershipField";
import { ClaimBanner } from "@/components/admin/detail/ClaimBanner";
import { useRecordFreshness } from "@/components/admin/detail/useRecordFreshness";
import { useCurrentUser } from "@/components/admin/CurrentUserProvider";
import { resolveRecordAccess } from "@/lib/permissions/staff";

export function ApplicationDetailView({
  detail,
  ownerOptions,
}: {
  detail: ApplicationDetailData;
  ownerOptions: OptionItem[];
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const { refreshAfterFailure } = useRecordFreshness();
  const currentUser = useCurrentUser();
  const access = resolveRecordAccess(currentUser, "applications", {
    ownerId: detail.ownerId,
    candidateOwnerId: detail.candidateOwnerId,
  });
  const { application, candidate, vacancy, documents, documentsAccess, notes, activity } = detail;

  const [status, setStatus] = useState<ApplicationStatus>(application.status);
  const [ownerId, setOwnerId] = useState(detail.ownerId ?? "");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showSaveFeedback, setShowSaveFeedback] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  function handleStatusChange(nextStatus: ApplicationStatus) {
    setStatus(nextStatus);
    setShowSaveFeedback(false);
    setSaveError(null);
  }

  function handleOwnerChange(nextOwnerId: string) {
    setOwnerId(nextOwnerId);
    setShowSaveFeedback(false);
    setSaveError(null);
  }

  async function handleSave() {
    setIsSaving(true);
    setSaveError(null);
    const result = await updateApplicationDetailAction(
      application.id,
      status,
      ownerId || null,
    );
    setIsSaving(false);

    if (!result.ok) {
      setSaveError(result.error);
      showToast("error", result.error);
      refreshAfterFailure();
      return;
    }
    setShowSaveFeedback(true);
    showToast("success", "Application updated.");
    router.refresh();
  }

  async function handleAddNote(text: string) {
    const result = await addApplicationNoteAction(application.id, text);
    // A refused note usually means access changed: re-read so restricted notes are not left on screen.
    if (!result.ok) refreshAfterFailure();
    return result;
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <Link
          href="/applications"
          className="flex w-fit items-center gap-1.5 rounded text-sm font-medium text-fg-muted outline-none transition-colors duration-150 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red"
        >
          <ArrowLeft size={16} />
          Applications
        </Link>

        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-fg">
              {application.candidateName}
            </h1>
            {/* The badge shows the persisted status; the rail's select is the unsaved draft. */}
            <StatusBadge status={application.status} />
          </div>
          <p className="text-sm text-fg-muted">
            {application.reference} · {application.jobTitle}
          </p>
          <p className="text-sm text-fg-muted">
            Applied {detail.submittedLabel}
          </p>
        </div>
      </div>

      <ClaimBanner module="applications" recordId={application.id} access={access} />

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-6">
          <CandidateSection candidate={candidate} />
          <ApplicationSection
            application={application}
            vacancy={vacancy}
            source={detail.source}
            applicantMessage={detail.applicantMessage}
          />
          <DocumentsSection documents={documents} access={documentsAccess} />
          <NotesSection
            entityId={application.id}
            initialNotes={notes}
            onAddNote={handleAddNote}
            visibility={access.notes}
            canAddNote={access.canAddNote}
          />
          <ActivitySection activity={activity} />
        </div>

        <ApplicationDetailSidebar
          status={status}
          onStatusChange={handleStatusChange}
          ownership={
            <OwnershipField
              module="applications"
              recordId={application.id}
              access={access}
              ownerId={detail.ownerId}
              ownerName={application.owner}
              label="Assigned recruiter"
              selectId="application-owner"
              draftOwnerId={ownerId}
              onDraftOwnerChange={handleOwnerChange}
              ownerOptions={ownerOptions}
            />
          }
          canEdit={access.canEdit}
          applicationReference={application.reference}
          appliedAt={application.appliedAt}
          source={detail.source}
          jobReference={application.jobReference}
          candidateReference={candidate.reference}
          showSaveFeedback={showSaveFeedback}
          saveError={saveError}
          isSaving={isSaving}
          onSave={handleSave}
        />
      </div>
    </div>
  );
}

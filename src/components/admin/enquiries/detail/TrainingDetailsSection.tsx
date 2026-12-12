import { DetailCard } from "@/components/admin/detail/DetailCard";
import { DetailField } from "@/components/admin/detail/DetailField";
import type { EnquiryType } from "@/lib/domain/types";
import type { TrainingDetails } from "@/lib/enquiries/training-details";

const NOT_PROVIDED = <span className="text-fg-muted">Not provided</span>;

const yesNo = (value: boolean | null) => (value === null ? NOT_PROVIDED : value ? "Yes" : "No");

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-[10.5px] font-medium uppercase tracking-wide text-fg-muted/80">{title}</h3>
      {children}
    </div>
  );
}

/**
 * The structured answers of a CPC Training or General Training enquiry. Renders nothing for any other kind of
 * enquiry. A training enquiry received before structured answers existed says so plainly instead of showing
 * empty or "No" answers for questions that were never asked.
 */
export function TrainingDetailsSection({
  type,
  training,
}: {
  type: EnquiryType;
  training: TrainingDetails | null;
}) {
  const isTrainingType = type === "CPC Training" || type === "General Training";
  if (!isTrainingType) return null;

  if (!training) {
    return (
      <DetailCard title={`${type} details`}>
        <p className="text-sm leading-relaxed text-fg-muted">
          Structured answers were not captured for this enquiry. Anything the enquirer provided is in the message above.
        </p>
      </DetailCard>
    );
  }

  const isCpc = training.trainingType === "cpc";
  const q = training.qualifications;
  const applicant = training.applicantType === "employer" ? "Employer" : isCpc ? "Individual driver" : "Individual";

  return (
    <DetailCard title={isCpc ? "CPC Training details" : "General Training details"}>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <DetailField label="Training type">{isCpc ? "CPC Training" : "General Training"}</DetailField>
        <DetailField label="Enquiring as">{applicant}</DetailField>
      </dl>

      {isCpc && q && (
        <Block title="Driving qualifications">
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <DetailField label="Driving licence categories">
              {q.licenceCategories.length === 0 && !q.otherCategory ? (
                NOT_PROVIDED
              ) : (
                <ul className="flex flex-col gap-0.5">
                  {q.licenceCategories.map((label) => (
                    <li key={label}>{label}</li>
                  ))}
                  {q.otherCategory && <li>Other: {q.otherCategory}</li>}
                </ul>
              )}
            </DetailField>
            <DetailField label="HGV licence held for">{q.hgvLicenceDuration ?? NOT_PROVIDED}</DetailField>
            <DetailField label="Valid DQC (Driver Qualification Card)">{yesNo(q.dqc)}</DetailField>
            <DetailField label="Valid Digital Tachograph Card">{yesNo(q.digitalTachographCard)}</DetailField>
          </dl>
        </Block>
      )}

      {(isCpc || training.applicantType === "employer" || training.preferredTiming || training.participants) && (
        <Block title={training.applicantType === "employer" ? "Workforce training" : "Training requested"}>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {training.applicantType === "employer" && (
              <DetailField label={isCpc ? "Number of drivers" : "Number of people"}>
                {training.participants ?? NOT_PROVIDED}
              </DetailField>
            )}
            {isCpc && <DetailField label="Preferred course format">{training.courseFormat ?? NOT_PROVIDED}</DetailField>}
            <DetailField label="Preferred timing">{training.preferredTiming ?? NOT_PROVIDED}</DetailField>
          </dl>
        </Block>
      )}

      {!isCpc && (
        <Block title="Training required">
          <p className="whitespace-pre-wrap rounded-md border border-surface-secondary bg-surface p-4 text-sm leading-relaxed text-fg">
            {training.trainingRequirements ?? "Not provided"}
          </p>
        </Block>
      )}

      {training.additionalInformation && (
        <Block title="Additional information">
          <p className="whitespace-pre-wrap rounded-md border border-surface-secondary bg-surface p-4 text-sm leading-relaxed text-fg">
            {training.additionalInformation}
          </p>
        </Block>
      )}
    </DetailCard>
  );
}

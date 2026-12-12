/**
 * Training enquiries (CPC Training and General Training) carry their structured answers in `enquiries.details`
 * (a versioned JSON object written only by the Website's trusted intake route; see migration
 * 20261212120100_enquiry_training_details.sql).
 *
 * This module turns that raw JSON into a typed, display-ready value. It is deliberately defensive: the column is
 * data from outside Admin, so nothing is trusted. An unknown or malformed value is dropped (or shown as received
 * as plain text), never thrown on, so one odd row can never break the enquiries screen. A row with no `details`
 * (every historical enquiry and every non-training enquiry) yields `null`: Admin then says "not provided", and
 * never invents a "No" for a question that was never asked.
 *
 * Pure and dependency-free so it can be unit-tested directly.
 */

export type TrainingKind = "cpc" | "general";
export type TrainingApplicant = "individual" | "employer";

export interface TrainingQualifications {
  /** Display labels, in the order the form lists them. Unknown stored codes are kept as received text. */
  licenceCategories: string[];
  /** The visitor's own wording for an "Other" licence category. */
  otherCategory: string | null;
  /** true = Yes, false = No, null = not answered. */
  dqc: boolean | null;
  digitalTachographCard: boolean | null;
  hgvLicenceDuration: string | null;
}

export interface TrainingDetails {
  trainingType: TrainingKind;
  applicantType: TrainingApplicant;
  /** Employer enquiries: how many drivers (CPC) or people (General) the training is for. */
  participants: number | null;
  courseFormat: string | null;
  preferredTiming: string | null;
  /** General Training: what training is needed. */
  trainingRequirements: string | null;
  /** The visitor's free-text "anything else". */
  additionalInformation: string | null;
  /** Individual CPC enquiries only. */
  qualifications: TrainingQualifications | null;
}

export const LICENCE_CATEGORY_LABELS: Record<string, string> = {
  B: "B (car)",
  BE: "BE (car and trailer)",
  C1: "C1 (medium vehicle)",
  C1E: "C1E (medium vehicle and trailer)",
  C: "C (large vehicle)",
  CE: "CE (large vehicle and trailer)",
  D1: "D1 (minibus)",
  D1E: "D1E (minibus and trailer)",
  D: "D (bus)",
  DE: "DE (bus and trailer)",
  other: "Other",
  none: "None of these",
};

export const HGV_DURATION_LABELS: Record<string, string> = {
  none: "Does not currently hold an HGV driving licence",
  under_1_year: "Less than 1 year",
  "1_to_3_years": "1 year to less than 3 years",
  "3_to_6_years": "3 years to less than 6 years",
  "6_to_10_years": "6 to 10 years",
  over_10_years: "More than 10 years",
};

const MAX_TEXT = 2000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed.slice(0, MAX_TEXT);
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 100000 ? value : null;
}

function yesNo(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function qualifications(raw: unknown): TrainingQualifications | null {
  if (!isRecord(raw)) return null;
  const codes = Array.isArray(raw.licenceCategories) ? raw.licenceCategories.filter((c): c is string => typeof c === "string") : [];
  const duration = text(raw.hgvLicenceDuration);
  return {
    licenceCategories: codes.map((code) => LICENCE_CATEGORY_LABELS[code] ?? code.slice(0, 40)),
    otherCategory: text(raw.otherCategory),
    dqc: yesNo(raw.dqc),
    digitalTachographCard: yesNo(raw.digitalTachographCard),
    hgvLicenceDuration: duration === null ? null : (HGV_DURATION_LABELS[duration] ?? duration.slice(0, 80)),
  };
}

/** `null` when there are no structured answers or the object is not a training-enquiry payload. */
export function parseTrainingDetails(raw: unknown): TrainingDetails | null {
  if (!isRecord(raw) || raw.schema !== "training_enquiry") return null;
  const trainingType = raw.trainingType;
  const applicantType = raw.applicantType;
  if (trainingType !== "cpc" && trainingType !== "general") return null;
  if (applicantType !== "individual" && applicantType !== "employer") return null;

  // Qualification answers belong only to an individual CPC enquiry; ignore them anywhere else.
  const showsQualifications = trainingType === "cpc" && applicantType === "individual";
  return {
    trainingType,
    applicantType,
    participants: count(raw.participants),
    courseFormat: text(raw.courseFormat),
    preferredTiming: text(raw.preferredTiming),
    trainingRequirements: text(raw.trainingRequirements),
    additionalInformation: text(raw.additionalInformation),
    qualifications: showsQualifications ? qualifications(raw.qualifications) : null,
  };
}

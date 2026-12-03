/**
 * The secondary line shown under each document. Pure so the "no history for limited viewers" rule
 * can be unit-tested: a Recruiter who can see only one version must never be shown "Version 2 of 3"
 * or "Since superseded", which would be wrong and would reveal that other versions exist.
 * `showHistory` comes from showsVersionHistory(access) in ./access-state.
 */

export function candidateDocumentContext(input: {
  version: number | undefined;
  isCurrent: boolean;
  uploaded: string;
  showHistory: boolean;
}): string {
  if (!input.showHistory) return `Uploaded ${input.uploaded}`;
  return `Version ${input.version} · ${input.isCurrent ? "Current" : "Superseded"} · Uploaded ${input.uploaded}`;
}

export function applicationDocumentContext(input: {
  linkedAt: string;
  numbering: { version: number; total: number } | null;
  isCurrent: boolean;
  showHistory: boolean;
}): string {
  const version =
    input.showHistory && input.numbering
      ? `Version ${input.numbering.version} of ${input.numbering.total}`
      : null;
  const standing = !input.showHistory
    ? null
    : input.isCurrent
      ? "Candidate's current version"
      : "Since superseded on the candidate profile";
  return [`Submitted with this application ${input.linkedAt}`, version, standing]
    .filter(Boolean)
    .join(" · ");
}

"use server";

import { revalidatePath } from "next/cache";
import { requireActiveProfile } from "@/lib/auth/profile";
import { canCreateRecord, isAdministrator } from "@/lib/permissions/staff";
import { NOT_PERMITTED_MESSAGE } from "@/lib/team/assignment-errors";
import type { Candidate } from "@/lib/domain/types";
import {
  addCandidateNote,
  createCandidate,
  type CreateCandidateInput,
  updateCandidateAvailabilityAndOwner,
} from "./queries";
import type { AddNoteResult, CandidateMutationResult, CreateCandidateResult } from "./types";
import { validateCandidateUpdateInput } from "./update-result";

/**
 * Every mutating Candidates action re-verifies the caller via
 * requireActiveProfile() itself, same reasoning as jobs/actions.ts: Server
 * Actions are independently-invokable endpoints, not covered by the (admin)
 * layout's render-time check. RLS is still what actually authorizes the
 * underlying insert/update.
 */

export async function updateCandidateDetailAction(
  candidateId: string,
  availability: Candidate["availability"],
  ownerId: string | null,
): Promise<CandidateMutationResult> {
  const profile = await requireActiveProfile();

  // Server Action arguments are untrusted: validate before touching the database.
  const input = validateCandidateUpdateInput(candidateId, availability, ownerId);
  if (!input.ok) return input;

  // Phase 5D: only administrators change the owner through "Save changes". A Recruiter's ownership moves
  // only through claim/release (lib/ownership/actions.ts), so a stale form can never release or reassign.
  const owner = isAdministrator(profile.role) ? ownerId : undefined;
  const result = await updateCandidateAvailabilityAndOwner(candidateId, availability, owner);
  if (result.ok) {
    revalidatePath(`/candidates/${candidateId}`);
    revalidatePath("/candidates");
  }
  return result;
}

export async function addCandidateNoteAction(
  candidateId: string,
  body: string,
): Promise<AddNoteResult> {
  const profile = await requireActiveProfile();
  const result = await addCandidateNote(candidateId, body, profile.id, profile.displayName);
  if (result.ok) {
    revalidatePath(`/candidates/${candidateId}`);
  }
  return result;
}

export async function createCandidateAction(
  input: CreateCandidateInput,
): Promise<CreateCandidateResult> {
  const profile = await requireActiveProfile();
  // Phase 5D: Viewers cannot create candidates, and a Recruiter creates them for themselves or unassigned
  // (the candidates insert policy enforces both; this returns a clear message first).
  if (!canCreateRecord(profile.role)) return { ok: false, error: NOT_PERMITTED_MESSAGE };
  if (!isAdministrator(profile.role) && input.ownerId && input.ownerId !== profile.id) {
    return { ok: false, error: "You can assign a new candidate only to yourself or leave them unassigned." };
  }
  const result = await createCandidate(input);
  if (result.ok) {
    revalidatePath("/candidates");
  }
  return result;
}

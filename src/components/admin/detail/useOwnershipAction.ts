"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/ui/Toast";
import { claimRecordAction, releaseRecordAction } from "@/lib/ownership/actions";
import { recordNoun, type OwnedModule } from "@/lib/permissions/staff";

export type OwnershipActionKind = "claim" | "release";

/**
 * Phase 5D: "Assign to me" / "Release", shared by the claim banner and the ownership field.
 *
 * Nothing is optimistic. Success is shown only once the server has confirmed the compare-and-set update;
 * the page is then re-read from the database (router.refresh), and because detail pages are keyed on the
 * persisted owner, the view remounts with the access the database now grants. CVs and notes are never
 * unlocked from the client. A failure also re-reads the page, since it usually means ownership moved.
 * A ref blocks duplicate submissions while a request is in flight.
 */
export function useOwnershipAction(module: OwnedModule, recordId: string) {
  const router = useRouter();
  const { showToast } = useToast();
  const inFlight = useRef(false);
  const [pending, setPending] = useState<OwnershipActionKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const noun = recordNoun(module);

  async function run(kind: OwnershipActionKind): Promise<boolean> {
    if (inFlight.current) return false;
    inFlight.current = true;
    setPending(kind);
    setError(null);
    let result: Awaited<ReturnType<typeof claimRecordAction>>;
    try {
      result = kind === "claim" ? await claimRecordAction(module, recordId) : await releaseRecordAction(module, recordId);
    } catch {
      result = { ok: false, error: "Something went wrong. Please try again.", stale: false };
    }
    inFlight.current = false;
    setPending(null);

    if (!result.ok) {
      setError(result.error);
      showToast("error", result.error);
      router.refresh();
      return false;
    }
    showToast("success", kind === "claim" ? `This ${noun} is now assigned to you.` : `This ${noun} has been released.`);
    router.refresh();
    return true;
  }

  return { pending, error, run };
}

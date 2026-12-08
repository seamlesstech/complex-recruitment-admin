"use client";

import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

/** Do not re-read more often than this when the tab is focused repeatedly. */
const MIN_INTERVAL_MS = 15_000;

/**
 * Phase 5D: keeps an open record in step with the database when ownership can change underneath it.
 *
 * Another staff member (or an administrator) may claim, release or reassign a record while this page is
 * open. The server already refuses anything the user may no longer do: saves and notes are checked by RLS,
 * and every document View / Download is re-authorized by /api/documents. This hook makes the screen catch
 * up too, so restricted notes and document links never linger from an earlier, wider access:
 *
 *   - when the tab becomes visible or the window regains focus, the page is re-read from the server
 *     (at most once every 15 seconds);
 *   - `refreshAfterFailure()` re-reads it after any refused or failed mutation, because a refusal is the
 *     usual sign that ownership changed.
 *
 * The detail pages are keyed on the persisted owner, so a different owner remounts the view: client state
 * (loaded notes, unsaved edits that are no longer allowed) is discarded rather than reconciled.
 * Nothing here unlocks anything; it only ever replaces what is shown with what the server now returns.
 */
export function useRecordFreshness() {
  const router = useRouter();
  const lastRefresh = useRef(0);

  const refresh = useCallback(() => {
    lastRefresh.current = Date.now();
    router.refresh();
  }, [router]);

  useEffect(() => {
    lastRefresh.current = Date.now();

    function maybeRefresh() {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastRefresh.current < MIN_INTERVAL_MS) return;
      refresh();
    }

    document.addEventListener("visibilitychange", maybeRefresh);
    window.addEventListener("focus", maybeRefresh);
    return () => {
      document.removeEventListener("visibilitychange", maybeRefresh);
      window.removeEventListener("focus", maybeRefresh);
    };
  }, [refresh]);

  return { refreshAfterFailure: refresh };
}

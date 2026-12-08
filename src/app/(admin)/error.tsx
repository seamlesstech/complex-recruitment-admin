"use client";

import { useEffect } from "react";
import { StatePanel } from "@/components/admin/states/StatePanel";

/**
 * Phase 5D: one error state for every Admin page. It never shows the error's message (which could carry
 * database detail); the digest lets the server log be matched if the user reports it.
 */
export default function AdminError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error("Admin page failed to load", error.digest ?? "");
  }, [error]);

  return (
    <StatePanel
      kind="error"
      title="This page couldn’t be loaded"
      message={
        <>
          Something went wrong while loading this information. Nothing has been changed.
          {error.digest ? <span className="mt-1 block text-xs">Reference: {error.digest}</span> : null}
        </>
      }
      action={{ href: "/", label: "Back to dashboard" }}
    >
      <button
        type="button"
        onClick={() => retry()}
        className="mt-2 flex h-9 items-center justify-center rounded-md bg-complex-red px-4 text-sm font-medium text-white outline-none transition-colors duration-150 hover:bg-complex-red/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red"
      >
        Try again
      </button>
    </StatePanel>
  );
}

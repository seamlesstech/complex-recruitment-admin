"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";

/**
 * Phase 5D: notifications are not delivered yet (Phase 5F), so the bell has no unread badge and its panel
 * says so plainly. Nothing here is fabricated; once real notifications exist this panel lists them.
 */
export function NotificationPopover() {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Notifications"
        className={`relative flex h-9 w-9 items-center justify-center rounded-md border outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red ${
          open ? "border-red-line bg-red-tint text-fg" : "border-transparent text-fg-muted hover:bg-hover hover:text-fg"
        }`}
      >
        <Bell size={19} strokeWidth={1.75} />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-surface-secondary bg-elevated shadow-md"
        >
          <div className="flex items-center justify-between border-b border-surface-secondary px-4 py-3">
            <h2 className="text-sm font-semibold text-fg">Notifications</h2>
          </div>
          <div className="flex flex-col gap-1 px-4 py-5">
            <p className="text-sm font-medium text-fg">Notifications aren&rsquo;t switched on yet</p>
            <p className="text-xs text-fg-muted">
              Nothing is being sent at the moment. Your preferences in Settings will apply once notifications
              are enabled.
            </p>
          </div>
          <div className="border-t border-surface-secondary p-2">
            <Link
              href="/settings?section=notifications"
              onClick={() => setOpen(false)}
              className="block w-full rounded-md px-3 py-2 text-center text-sm font-medium text-fg outline-none transition-colors duration-150 hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red"
            >
              Notification preferences
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}

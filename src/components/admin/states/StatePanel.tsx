import Link from "next/link";
import type { ReactNode } from "react";
import { AlertCircle, Clock, Lock, SearchX } from "lucide-react";

const ICONS = {
  restricted: Lock,
  unavailable: Clock,
  "not-found": SearchX,
  error: AlertCircle,
} as const;

export type StateKind = keyof typeof ICONS;

const linkClass =
  "mt-2 rounded text-sm font-medium text-complex-red outline-none transition-colors duration-150 hover:text-complex-red/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red";

/**
 * Phase 5D: the one panel for a whole-page state that is not data, so they read and look the same everywhere:
 *
 *   restricted   the role may not open this (the database refuses it as well);
 *   unavailable  the feature is not switched on yet (e.g. activity history, notifications);
 *   not-found    the record does not exist, or is no longer visible to this user;
 *   error        the data could not be loaded.
 *
 * Messages must stay honest: never imply data exists when the user may not know, never invent content.
 */
export function StatePanel({
  kind,
  title,
  message,
  action,
  children,
}: {
  kind: StateKind;
  title: string;
  message: ReactNode;
  action?: { href: string; label: string };
  children?: ReactNode;
}) {
  const Icon = ICONS[kind];
  return (
    <div
      role={kind === "error" ? "alert" : undefined}
      data-state={kind}
      className="flex flex-col items-center justify-center gap-2 rounded-lg border border-surface-secondary bg-card px-6 py-16 text-center"
    >
      <Icon size={20} className="text-fg-muted" aria-hidden="true" />
      <p className="text-sm font-semibold text-fg">{title}</p>
      <div className="max-w-md text-sm text-fg-muted">{message}</div>
      {children}
      {action ? (
        <Link href={action.href} className={linkClass}>
          {action.label}
        </Link>
      ) : null}
    </div>
  );
}

export function RecordNotFound({ noun, backHref, backLabel }: { noun: string; backHref: string; backLabel: string }) {
  return (
    <StatePanel
      kind="not-found"
      title={`${noun.charAt(0).toUpperCase()}${noun.slice(1)} not found`}
      message={`This ${noun} doesn’t exist, has been archived, or is no longer available to you.`}
      action={{ href: backHref, label: backLabel }}
    />
  );
}

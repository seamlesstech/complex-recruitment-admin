"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import { FormSection } from "@/components/admin/forms/FormSection";
import { Toggle } from "@/components/admin/forms/Toggle";
import { useToast } from "@/components/ui/Toast";
import { saveNotificationPreferencesAction } from "@/lib/settings/actions";
import type { NotificationPreferenceRow } from "@/lib/settings/queries";

type Channels = { inApp: boolean; email: boolean };

function toMap(rows: NotificationPreferenceRow[]): Record<string, Channels> {
  return Object.fromEntries(rows.map((row) => [row.eventKey, { inApp: row.inApp, email: row.email }]));
}

/**
 * Phase 5D: notification preferences, saved for real to notification_preferences (own rows only, under
 * row-level security). Delivery is not switched on yet, and the section says so: choosing a preference
 * here sends nothing. "Saved" appears only after the database confirms the write.
 */
export function NotificationsSection({ preferences }: { preferences: NotificationPreferenceRow[] | null }) {
  const router = useRouter();
  const { showToast } = useToast();
  const inFlight = useRef(false);
  const [saved, setSaved] = useState(() => (preferences ? toMap(preferences) : {}));
  const [draft, setDraft] = useState(saved);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  if (!preferences) {
    return (
      <FormSection title="Notification preferences" description="Choose which events you want to hear about.">
        <div role="alert" className="flex items-start gap-2 rounded-md border border-red-line bg-red-tint px-3 py-2 text-sm text-complex-red">
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>Your notification preferences couldn’t be loaded. Refresh the page to try again.</span>
        </div>
      </FormSection>
    );
  }

  const changed = preferences.filter(
    (row) => draft[row.eventKey].inApp !== saved[row.eventKey].inApp || draft[row.eventKey].email !== saved[row.eventKey].email,
  );
  const dirty = changed.length > 0;

  function toggle(eventKey: string, channel: keyof Channels, value: boolean) {
    setDraft((previous) => ({ ...previous, [eventKey]: { ...previous[eventKey], [channel]: value } }));
    setConfirmed(false);
    setError(null);
  }

  async function save() {
    if (inFlight.current || !dirty) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    const changes = changed.map((row) => ({ eventKey: row.eventKey, ...draft[row.eventKey] }));
    let result: Awaited<ReturnType<typeof saveNotificationPreferencesAction>>;
    try {
      result = await saveNotificationPreferencesAction(changes);
    } catch {
      result = { ok: false, error: "Your preferences couldn’t be saved. Please try again." };
    }
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSaved(draft);
    setConfirmed(true);
    showToast("success", "Your notification preferences have been saved.");
    router.refresh();
  }

  return (
    <FormSection title="Notification preferences" description="Choose which events you want to hear about.">
      <div className="flex items-start gap-2 rounded-md bg-surface px-3 py-2.5 text-xs text-fg-muted" data-testid="delivery-not-enabled">
        <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>
          Notifications aren’t switched on yet, so nothing is sent at the moment. Your choices are saved now
          and will apply once in-app and email notifications are enabled.
        </span>
      </div>

      <fieldset disabled={pending} className="flex flex-col">
        <legend className="sr-only">Notification events</legend>
        {preferences.map((event, index) => (
          <div
            key={event.eventKey}
            className={`flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6 ${
              index === 0 ? "" : "border-t border-surface-secondary"
            }`}
          >
            <div className="flex flex-col gap-0.5 sm:max-w-sm">
              <span className="text-sm font-medium text-fg">{event.label}</span>
              {event.description ? <span className="text-xs text-fg-muted">{event.description}</span> : null}
            </div>
            <div className="flex shrink-0 items-center gap-6" role="group" aria-label={event.label}>
              <Toggle
                id={`${event.eventKey}-in-app`}
                label="In-app"
                checked={draft[event.eventKey].inApp}
                disabled={pending}
                onChange={(checked) => toggle(event.eventKey, "inApp", checked)}
              />
              <Toggle
                id={`${event.eventKey}-email`}
                label="Email"
                checked={draft[event.eventKey].email}
                disabled={pending}
                onChange={(checked) => toggle(event.eventKey, "email", checked)}
              />
            </div>
          </div>
        ))}
      </fieldset>

      <div className="flex flex-col gap-2 border-t border-surface-secondary pt-5">
        {confirmed && !dirty ? (
          <div role="status" className="flex items-center gap-2 text-xs font-medium text-fg">
            <CheckCircle2 size={14} className="shrink-0 text-chip-strong" aria-hidden="true" />
            <span>Saved.</span>
          </div>
        ) : null}
        {error ? (
          <div role="alert" className="flex items-center gap-2 text-xs font-medium text-complex-red">
            <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={save}
            disabled={pending || !dirty}
            aria-busy={pending}
            className="flex h-10 w-fit items-center justify-center rounded-md bg-complex-red px-4 text-sm font-medium text-white transition-colors duration-150 hover:bg-complex-red/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending ? "Saving…" : "Save preferences"}
          </button>
          {dirty && !pending ? (
            <button
              type="button"
              onClick={() => {
                setDraft(saved);
                setError(null);
              }}
              className="h-10 rounded-md px-3 text-sm font-medium text-fg-muted outline-none hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red"
            >
              Discard changes
            </button>
          ) : null}
        </div>
      </div>
    </FormSection>
  );
}

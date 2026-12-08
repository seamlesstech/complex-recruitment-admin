"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { Avatar } from "@/components/admin/Avatar";
import { FormField } from "@/components/admin/forms/FormField";
import { FormSection } from "@/components/admin/forms/FormSection";
import { TextInput } from "@/components/admin/forms/TextInput";
import { useCurrentUser } from "@/components/admin/CurrentUserProvider";
import { useToast } from "@/components/ui/Toast";
import { getStatusLabel, type ProfileStatus } from "@/lib/auth/roles";
import { updateDisplayNameAction } from "@/lib/settings/actions";
import { DISPLAY_NAME_MAX, normaliseDisplayName } from "@/lib/settings/validation";

const readOnlyClass = "cursor-default bg-surface font-medium text-fg";

/**
 * Phase 5D: My profile, saved for real. Only the display name is editable; initials are derived by the
 * database from it. The sign-in email, role and account status are shown read-only (role and status are
 * managed by a Super Admin; changing the sign-in email is not offered). Success is shown only after the
 * server confirms the update; the shell then refreshes from the database.
 */
export function ProfileSection({ accountStatus }: { accountStatus: ProfileStatus }) {
  const router = useRouter();
  const { showToast } = useToast();
  const currentUser = useCurrentUser();
  const inFlight = useRef(false);
  const [name, setName] = useState(currentUser.displayName);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const normalised = normaliseDisplayName(name);
  const dirty = !normalised.ok || normalised.value !== currentUser.displayName;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    setSaved(false);
    if (!normalised.ok) {
      setError(normalised.error);
      return;
    }
    if (!dirty) return;

    inFlight.current = true;
    setPending(true);
    setError(null);
    let result: Awaited<ReturnType<typeof updateDisplayNameAction>>;
    try {
      result = await updateDisplayNameAction(name);
    } catch {
      result = { ok: false, error: "Your name couldn’t be saved. Please try again." };
    }
    inFlight.current = false;
    setPending(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }
    setName(result.displayName);
    setSaved(!result.unchanged);
    if (!result.unchanged) showToast("success", "Your profile has been updated.");
    router.refresh();
  }

  return (
    <FormSection title="My profile" description="How you appear to colleagues in Complex Admin.">
      <div className="flex items-center gap-3">
        <Avatar initials={currentUser.initials} />
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium text-fg">{currentUser.displayName}</span>
          <span className="text-xs text-fg-muted">{currentUser.roleLabel}</span>
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
        <FormField
          label="Full name"
          htmlFor="profile-name"
          error={error ?? undefined}
          helper="Your initials are updated from your name automatically."
        >
          <TextInput
            id="profile-name"
            value={name}
            maxLength={DISPLAY_NAME_MAX + 20}
            autoComplete="name"
            aria-invalid={error ? true : undefined}
            disabled={pending}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
              setSaved(false);
            }}
          />
        </FormField>

        <FormField
          label="Sign-in email"
          htmlFor="profile-email"
          helper="Your sign-in email can’t be changed here. Ask a Super Admin if it needs to change."
        >
          <TextInput id="profile-email" type="email" value={currentUser.email} readOnly className={readOnlyClass} />
        </FormField>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <FormField label="Role" htmlFor="profile-role" helper="Managed by a Super Admin.">
            <TextInput id="profile-role" value={currentUser.roleLabel} readOnly className={readOnlyClass} />
          </FormField>
          <FormField label="Account status" htmlFor="profile-status">
            <TextInput
              id="profile-status"
              value={getStatusLabel(accountStatus)}
              readOnly
              className={readOnlyClass}
            />
          </FormField>
        </div>

        <div className="flex flex-col gap-2 border-t border-surface-secondary pt-5">
          {saved ? (
            <div role="status" className="flex items-center gap-2 text-xs font-medium text-fg">
              <CheckCircle2 size={14} className="shrink-0 text-chip-strong" aria-hidden="true" />
              <span>Saved.</span>
            </div>
          ) : null}
          {error && normalised.ok ? (
            <div role="alert" className="flex items-center gap-2 text-xs font-medium text-complex-red">
              <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}
          <button
            type="submit"
            disabled={pending || !dirty}
            aria-busy={pending}
            className="flex h-10 w-fit items-center justify-center rounded-md bg-complex-red px-4 text-sm font-medium text-white transition-colors duration-150 hover:bg-complex-red/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending ? "Saving…" : "Save profile"}
          </button>
        </div>
      </form>
    </FormSection>
  );
}

"use server";

import { revalidatePath } from "next/cache";
import { requireActiveProfile } from "@/lib/auth/profile";
import { createClient } from "@/lib/supabase/server";
import { normaliseDisplayName, validatePreferenceChanges } from "./validation";

/**
 * Phase 5D: the real My profile and Notification preferences saves.
 *
 * Both run with the caller's own session; no service role. Row-level security and column grants decide:
 * a member may change only their own display name (initials are derived by the database), and only
 * their own preference rows. Email, role and account status are never accepted here. A success is
 * returned only after the database confirms the write.
 */

export type ProfileSaveResult =
  | { ok: true; displayName: string; initials: string | null; unchanged: boolean }
  | { ok: false; error: string };

export async function updateDisplayNameAction(input: unknown): Promise<ProfileSaveResult> {
  const profile = await requireActiveProfile();
  const parsed = normaliseDisplayName(input);
  if (!parsed.ok) return parsed;

  if (parsed.value === profile.displayName) {
    return { ok: true, displayName: profile.displayName, initials: profile.initials, unchanged: true };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .update({ display_name: parsed.value })
    .eq("id", profile.id)
    .select("display_name, initials");

  if (error || !data || data.length !== 1) {
    if (error) console.error("updateDisplayNameAction failed:", error.code);
    return { ok: false, error: "Your name couldn’t be saved. Please try again." };
  }

  // The name and initials appear in the shell, the Team page and record owners.
  revalidatePath("/", "layout");
  return { ok: true, displayName: data[0].display_name, initials: data[0].initials, unchanged: false };
}

export type PreferencesSaveResult = { ok: true } | { ok: false; error: string };

export async function saveNotificationPreferencesAction(input: unknown): Promise<PreferencesSaveResult> {
  const profile = await requireActiveProfile();
  const supabase = await createClient();

  const types = await supabase.from("notification_event_types").select("key");
  if (types.error) {
    console.error("saveNotificationPreferencesAction (event types) failed:", types.error.code);
    return { ok: false, error: "Your preferences couldn’t be saved. Please try again." };
  }
  const parsed = validatePreferenceChanges(input, new Set(types.data.map((row) => row.key)));
  if (!parsed.ok) return parsed;

  const { data, error } = await supabase
    .from("notification_preferences")
    .upsert(
      parsed.value.map((change) => ({
        profile_id: profile.id,
        event_key: change.eventKey,
        in_app: change.inApp,
        email: change.email,
      })),
      { onConflict: "profile_id,event_key" },
    )
    .select("event_key");

  if (error || !data || data.length !== parsed.value.length) {
    if (error) console.error("saveNotificationPreferencesAction failed:", error.code);
    return { ok: false, error: "Your preferences couldn’t be saved. Please try again." };
  }

  revalidatePath("/settings");
  return { ok: true };
}

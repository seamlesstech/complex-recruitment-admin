import "server-only";
import { createClient } from "@/lib/supabase/server";

export interface NotificationPreferenceRow {
  eventKey: string;
  label: string;
  description: string | null;
  inApp: boolean;
  email: boolean;
}

/**
 * Phase 5D: the signed-in member's effective notification preferences: their saved choice for each event
 * type, or the event type's default where they have not chosen. Reads the security-invoker view
 * effective_notification_preferences (filtered to auth.uid()) with the caller's own session.
 * Returns null when they cannot be loaded, so the page shows an error rather than invented values.
 */
export async function getNotificationPreferences(): Promise<NotificationPreferenceRow[] | null> {
  const supabase = await createClient();
  const [types, effective] = await Promise.all([
    supabase
      .from("notification_event_types")
      .select("key, label, description, default_in_app, default_email")
      .order("created_at", { ascending: true })
      .order("key", { ascending: true }),
    supabase.from("effective_notification_preferences").select("event_key, in_app, email"),
  ]);
  if (types.error || effective.error) {
    console.error("getNotificationPreferences failed:", (types.error ?? effective.error)?.code);
    return null;
  }

  const byKey = new Map(effective.data.map((row) => [row.event_key, row]));
  return types.data.map((type) => {
    const row = byKey.get(type.key);
    return {
      eventKey: type.key,
      label: type.label,
      description: type.description,
      inApp: row?.in_app ?? type.default_in_app,
      email: row?.email ?? type.default_email,
    };
  });
}

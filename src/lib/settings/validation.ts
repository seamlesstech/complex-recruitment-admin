/**
 * Phase 5D: input rules for the real My profile and Notification preferences saves. Pure (no server-only
 * imports) so the same rules run in the server actions and in the unit tests. The database remains the
 * final word: the profile trigger trims the name and derives initials, RLS limits each write to the
 * caller's own row, and the event-key foreign key rejects anything that is not a real event type.
 */

export const DISPLAY_NAME_MAX = 80;

export type DisplayNameResult = { ok: true; value: string } | { ok: false; error: string };

// C0/C1 control characters, plus the Unicode line/paragraph separators and bidi overrides that could make a
// name render misleadingly elsewhere in the interface.
const FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

export function normaliseDisplayName(input: unknown): DisplayNameResult {
  if (typeof input !== "string") return { ok: false, error: "Enter your full name." };
  if (FORBIDDEN_CHARACTERS.test(input.replace(/[\t\n\r]/g, " "))) {
    return { ok: false, error: "Your name contains characters that can’t be used." };
  }
  const value = input.replace(/\s+/g, " ").trim();
  if (value.length === 0) return { ok: false, error: "Enter your full name." };
  if (value.length > DISPLAY_NAME_MAX) {
    return { ok: false, error: `Your name must be ${DISPLAY_NAME_MAX} characters or fewer.` };
  }
  return { ok: true, value };
}

export interface PreferenceChange {
  eventKey: string;
  inApp: boolean;
  email: boolean;
}

export type PreferenceChangesResult = { ok: true; value: PreferenceChange[] } | { ok: false; error: string };

/**
 * Accepts only a list of { eventKey, inApp, email } for known event keys, each at most once. Anything else
 * is rejected whole, never partially applied.
 */
export function validatePreferenceChanges(input: unknown, knownKeys: ReadonlySet<string>): PreferenceChangesResult {
  const invalid = { ok: false as const, error: "These preferences couldn’t be saved. Refresh the page and try again." };
  if (!Array.isArray(input) || input.length === 0 || input.length > knownKeys.size) return invalid;
  const seen = new Set<string>();
  const value: PreferenceChange[] = [];
  for (const item of input) {
    if (typeof item !== "object" || item === null) return invalid;
    const { eventKey, inApp, email } = item as Record<string, unknown>;
    if (typeof eventKey !== "string" || !knownKeys.has(eventKey) || seen.has(eventKey)) return invalid;
    if (typeof inApp !== "boolean" || typeof email !== "boolean") return invalid;
    seen.add(eventKey);
    value.push({ eventKey, inApp, email });
  }
  return { ok: true, value };
}

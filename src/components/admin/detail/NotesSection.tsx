"use client";

import { useState } from "react";
import { DetailCard } from "./DetailCard";
import { TextArea } from "@/components/admin/forms/TextArea";
import { useToast } from "@/components/ui/Toast";
import type { NoteRecord } from "@/lib/domain/detail";
import { NOTES_RESTRICTED_MESSAGE } from "@/lib/permissions/staff";

interface NotesSectionProps {
  entityId: string;
  initialNotes: NoteRecord[];
  /**
   * Persists the note for real (the author comes from the server's own
   * authenticated session — never trusted from here). Every detail screen
   * is now live, so there is no local-only/preview mode any more.
   */
  onAddNote: (text: string) => Promise<{ ok: true; note: NoteRecord } | { ok: false; error: string }>;
  /**
   * Phase 5D, presentation only (the note policies decide): "restricted" replaces the list with an
   * explanation that reveals nothing (no count, no "none yet"), and Add Note appears only when permitted.
   */
  visibility?: "full" | "restricted";
  canAddNote?: boolean;
}

export function NotesSection({
  entityId,
  initialNotes,
  onAddNote,
  visibility = "restricted",
  canAddNote = false,
}: NotesSectionProps) {
  const { showToast } = useToast();
  const [notes, setNotes] = useState(initialNotes);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const textareaId = `${entityId}-new-note`;

  async function handleAddNote() {
    const text = draft.trim();
    if (!text) return;

    setIsSaving(true);
    setError(null);
    const result = await onAddNote(text);
    setIsSaving(false);

    if (!result.ok) {
      setError(result.error);
      showToast("error", result.error);
      return;
    }
    setNotes((previous) => [...previous, result.note]);
    setDraft("");
    showToast("success", "Note added.");
  }

  if (visibility === "restricted") {
    return (
      <DetailCard title="Internal notes">
        <p className="text-sm text-fg-muted" data-testid="notes-restricted">
          {NOTES_RESTRICTED_MESSAGE}
        </p>
      </DetailCard>
    );
  }

  return (
    <DetailCard title="Internal notes">
      {notes.length > 0 ? (
        <ul className="flex flex-col divide-y divide-surface-secondary">
          {notes.map((note) => (
            <li
              key={note.id}
              className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0"
            >
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-fg">{note.author}</span>
                <span className="text-fg-muted">{note.timestamp}</span>
              </div>
              <p className="text-sm text-fg">{note.text}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-fg-muted">No internal notes yet.</p>
      )}

      {canAddNote ? (
      <div className="flex flex-col gap-2 border-t border-surface-secondary pt-4">
        <label htmlFor={textareaId} className="sr-only">
          Add an internal note
        </label>
        <TextArea
          id={textareaId}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Add an internal note…"
          rows={3}
        />
        {error ? (
          <p className="text-xs font-medium text-complex-red" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-fg-muted">
            Internal: visible to administrators and the recruiter responsible for this record.
          </p>
          <button
            type="button"
            onClick={handleAddNote}
            disabled={!draft.trim() || isSaving}
            className="flex h-9 shrink-0 items-center justify-center rounded-md border border-surface-secondary bg-card px-4 text-sm font-medium text-fg outline-none transition-colors duration-150 hover:border-contrast hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red disabled:cursor-default disabled:opacity-50 disabled:hover:border-surface-secondary disabled:hover:bg-card"
          >
            {isSaving ? "Saving…" : "Add note"}
          </button>
        </div>
      </div>
      ) : null}
    </DetailCard>
  );
}

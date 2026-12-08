import { DetailCard } from "./DetailCard";
import type { ActivityItem } from "@/lib/domain/detail";

/**
 * Phase 5D: the entries are derived from the record's own dates and the notes this user may read; a full
 * change history is not recorded yet (Phase 5F), and the card says so rather than implying completeness.
 */
export function ActivitySection({ activity }: { activity: ActivityItem[] }) {
  return (
    <DetailCard title="Activity">
      {activity.length === 0 ? (
        <p className="text-sm text-fg-muted">Nothing to show yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-surface-secondary">
          {activity.map((event) => (
            <li
              key={event.id}
              className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
            >
              <span
                className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-marker-neutral"
                aria-hidden="true"
              />
              <span className="flex flex-1 flex-col gap-0.5">
                <span className="text-sm text-fg">{event.description}</span>
                <span className="text-xs text-fg-muted">{event.timestamp}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 border-t border-surface-secondary pt-3 text-xs text-fg-muted">
        A full change history isn’t recorded yet.
      </p>
    </DetailCard>
  );
}

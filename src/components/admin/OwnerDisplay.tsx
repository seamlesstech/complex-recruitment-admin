import { Avatar } from "@/components/admin/Avatar";

/** Shown to a Viewer, who may see whether a record is assigned but not to whom (Phase 5C). */
const ASSIGNED_ONLY = "Assigned";

function initialsFor(name: string) {
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function OwnerDisplay({ owner }: { owner: string | null }) {
  if (!owner) {
    return <span className="text-fg-muted">Unassigned</span>;
  }

  if (owner === ASSIGNED_ONLY) {
    return <span className="text-fg">Assigned</span>;
  }

  return (
    <span className="flex items-center gap-2">
      <Avatar initials={initialsFor(owner)} size="sm" />
      <span className="text-fg">{owner}</span>
    </span>
  );
}

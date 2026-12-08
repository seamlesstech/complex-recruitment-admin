import { Avatar } from "@/components/admin/Avatar";
import { VIEWER_ASSIGNED_LABEL } from "@/lib/viewer/labels";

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

  // A Viewer may see whether a record is assigned, never to whom (Phase 5C): no name, no avatar.
  if (owner === VIEWER_ASSIGNED_LABEL) {
    return <span className="text-fg">Assigned</span>;
  }

  return (
    <span className="flex items-center gap-2">
      <Avatar initials={initialsFor(owner)} size="sm" />
      <span className="text-fg">{owner}</span>
    </span>
  );
}

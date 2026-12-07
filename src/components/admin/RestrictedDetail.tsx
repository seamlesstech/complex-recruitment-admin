import Link from "next/link";
import { Lock } from "lucide-react";

/**
 * Phase 5C: shown instead of a record's detail page to a role that is not allowed to read personal data
 * (the Viewer). The page decides this BEFORE it queries anything, so no personal data is fetched,
 * rendered on the server or included in the client payload; the database refuses the read as well.
 */
export function RestrictedDetail({
  subject,
  backHref,
  backLabel,
}: {
  subject: string;
  backHref: string;
  backLabel: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-surface-secondary bg-card px-6 py-20 text-center">
      <Lock size={20} className="text-fg-muted" aria-hidden="true" />
      <p className="text-sm font-semibold text-fg">Restricted for your role</p>
      <p className="max-w-md text-sm text-fg-muted">
        {subject} contains personal or internal details that the Viewer role can&rsquo;t open. The list
        shows the references, statuses and totals your role can see.
      </p>
      <Link
        href={backHref}
        className="mt-2 rounded text-sm font-medium text-complex-red outline-none transition-colors duration-150 hover:text-complex-red/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red"
      >
        {backLabel}
      </Link>
    </div>
  );
}

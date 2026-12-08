import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Phase 5D: a list row's primary cell. It links to the record's detail page only when the user can open
 * it; otherwise (a Viewer) it renders the same content as plain text, so nothing looks clickable.
 * The detail pages still refuse a Viewer on the server; this only stops the list pointing there.
 */
export function RecordLink({
  href,
  enabled,
  className,
  children,
}: {
  href: string;
  enabled: boolean;
  className: string;
  children: ReactNode;
}) {
  if (!enabled) return <div className={className}>{children}</div>;
  return (
    <Link
      href={href}
      className={`${className} rounded outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red`}
    >
      {children}
    </Link>
  );
}

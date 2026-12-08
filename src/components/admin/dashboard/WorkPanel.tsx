import Link from "next/link";
import { SectionHeader } from "@/components/admin/SectionHeader";
import type { WorkRow } from "@/lib/dashboard/work";

/**
 * Phase 5D: real ownership counts per module, read with the caller's own session. Three distinct
 * measures, never mixed:
 *
 *   Assigned to you      your personal workload;
 *   Unassigned           open records with no owner, across the organisation (the queue anyone eligible
 *                        can take with Assign to me);
 *   All open             every open record across the organisation, whoever owns it.
 *
 * "Open" differs per module and is stated on each row (candidates have no closed status, so every
 * non-archived candidate counts). A Recruiter sees "Your work"; an administrator "Work allocation".
 */
export function WorkPanel({ rows, variant }: { rows: WorkRow[]; variant: "recruiter" | "administrator" }) {
  const title = variant === "recruiter" ? "Your work" : "Work allocation";
  const description =
    variant === "recruiter"
      ? "Open records assigned to you, open records with no owner yet, and all open records across the organisation."
      : "Open records assigned to you, open records across the organisation that still need an owner, and all open records.";
  const totalUnassigned = rows.reduce((sum, row) => sum + row.unassigned, 0);
  const headerClass = "px-2 py-2.5 text-right align-bottom font-semibold sm:px-4";
  const cellClass = "px-2 py-3 text-right tabular-nums sm:px-4";

  return (
    <section className="flex flex-col gap-3" aria-labelledby="work-panel-title">
      <div className="flex flex-col gap-1">
        <SectionHeader title={title} />
        <p className="text-xs text-fg-muted">{description}</p>
      </div>
      <div className="overflow-hidden rounded-lg border border-surface-secondary bg-card">
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption id="work-panel-title" className="sr-only">
            {title}
          </caption>
          <thead>
            <tr className="border-b border-surface-secondary text-left text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
              <th scope="col" className="px-3 py-2.5 align-bottom font-semibold sm:px-4">
                Area
              </th>
              <th scope="col" className={headerClass}>
                Assigned to you
              </th>
              <th scope="col" className={headerClass}>
                Unassigned
              </th>
              <th scope="col" className={headerClass}>
                All open
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-secondary">
            {rows.map((row) => (
              <tr key={row.module}>
                <th scope="row" className="px-3 py-3 text-left font-normal sm:px-4">
                  <Link
                    href={row.href}
                    className="rounded font-medium text-fg outline-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-complex-red"
                  >
                    {row.label}
                  </Link>
                  <span className="block text-xs text-fg-muted">{row.scope}</span>
                </th>
                <td className={`${cellClass} text-fg`}>{row.mine}</td>
                <td
                  className={`${cellClass} ${
                    row.unassigned > 0 ? "font-semibold text-fg" : "text-fg-muted"
                  }`}
                >
                  {row.unassigned}
                </td>
                <td className={`${cellClass} text-fg-muted`}>{row.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <p className="border-t border-surface-secondary px-4 py-3 text-xs text-fg-muted">
          {totalUnassigned === 0
            ? "Every open record has an owner. Unassigned and All open are organisation-wide."
            : "Unassigned and All open are organisation-wide. Assigned to you is your own workload."}
        </p>
      </div>
    </section>
  );
}

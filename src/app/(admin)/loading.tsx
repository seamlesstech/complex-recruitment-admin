/**
 * Phase 5D: a neutral skeleton while an Admin page loads. It shows shape only (no numbers or names), so
 * nothing on screen can be mistaken for data.
 */
export default function AdminLoading() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading…</span>
      <div className="flex flex-col gap-2" aria-hidden="true">
        <div className="h-7 w-48 animate-pulse rounded-md bg-surface-secondary" />
        <div className="h-4 w-80 max-w-full animate-pulse rounded-md bg-surface-secondary/70" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-hidden="true">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="h-[120px] animate-pulse rounded-lg border border-surface-secondary bg-card" />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-lg border border-surface-secondary bg-card" aria-hidden="true" />
    </div>
  );
}

import type { ReactNode } from "react";

/** One dashboard section: a titled card, with an optional control (a link or count) on the title's right. */
export function DashboardCard({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  const id = `dashboard-${title.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id={id} className="min-w-0 truncate text-xs font-semibold tracking-wide text-zinc-400 uppercase">
          {title}
        </h2>
        {aside && <div className="shrink-0">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

/** "+n more · Show all" under a list cut to its first rows, or "Show fewer" once expanded. */
export function ShowMore({ hidden, expanded, onToggle }: { hidden: number; expanded: boolean; onToggle: () => void }) {
  if (hidden <= 0 && !expanded) return null;
  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={onToggle}
      className="mt-2 rounded-md px-1.5 py-0.5 text-xs font-medium text-indigo-300 hover:bg-zinc-800 hover:text-indigo-200"
    >
      {expanded ? "Show fewer" : `+${hidden} more · Show all`}
    </button>
  );
}

/** A quiet one-line note for an empty section. */
export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="text-sm text-zinc-500">{children}</p>;
}

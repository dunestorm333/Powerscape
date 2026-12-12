import type { ReactNode } from "react";

/**
 * A content page (Settings, Profile, Team, Archived) in its own floating island, like the boards'
 * panels: inset an 8px gap from the header, the window's right and bottom edges (the sidebar's gap
 * is already before the page), scrolling inside itself. Frosted over the background (index.css).
 */
export function PageIsland({ children }: { children: ReactNode }) {
  return (
    <div className="h-full pt-2 pr-2 pb-2">
      <div data-page-island className="relative flex h-full flex-col rounded-xl border border-zinc-800 bg-zinc-950 shadow-lg shadow-black/20">
        <div data-page-island-scroll className="min-h-0 flex-1 overflow-y-auto rounded-[inherit]">
          {children}
        </div>
      </div>
    </div>
  );
}

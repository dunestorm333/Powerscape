import { useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { initialFilters, type KanbanFilterState } from "../../lib/kanbanFilters";
import { usePersonalProject } from "../../queries/usePersonalBoard";
import { PhaseCanvas } from "../projects/PhaseCanvas";
import { ErrorText } from "../shared/ui";

/**
 * The personal board at /board: the phase canvas of the user's hidden personal project, exactly
 * like the roadmap's project focus view but without phase dependency links, the date ruler and
 * the project inspector.
 */
export function PersonalBoardPage() {
  const { tag } = useSearch({ strict: false }) as { tag?: number };
  const project = usePersonalProject();
  const [filters, setFilters] = useState<KanbanFilterState>(() => initialFilters(tag));
  // A tag link while already on the board (search results) re-selects that tag.
  const [seenTag, setSeenTag] = useState(tag);
  if (tag !== seenTag) {
    setSeenTag(tag);
    setFilters(initialFilters(tag));
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-zinc-800 px-6 py-3">
        <h1 className="text-lg font-semibold">My board</h1>
        <p className="text-sm text-zinc-400">Your private phases and tasks. Nobody else can see them.</p>
      </header>
      <div className="relative min-h-0 flex-1">
        {project.data ? (
          <PhaseCanvas detail={project.data} personal filters={filters} onFiltersChange={setFilters} />
        ) : project.isError ? (
          <div className="p-6">
            <ErrorText error={project.error} />
          </div>
        ) : (
          <p className="p-6 text-zinc-400">Loading…</p>
        )}
      </div>
    </div>
  );
}

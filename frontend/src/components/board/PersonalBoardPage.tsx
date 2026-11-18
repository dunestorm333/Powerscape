import { useState } from "react";
import { BoardScopeContext } from "../../lib/boardScope";
import { NO_FILTERS, type KanbanFilterState } from "../../lib/kanbanFilters";
import { usePersonalProject } from "../../queries/usePersonalBoard";
import { PhaseCanvas } from "../projects/PhaseCanvas";
import { ErrorText } from "../shared/ui";

/**
 * The personal board at /board: the phase canvas of the user's hidden personal project, exactly
 * like the roadmap's project focus view but without phase dependency links, the date ruler and
 * the project inspector. It shows the same tasks whichever workspace is current, and uses the
 * user's personal task tags.
 */
export function PersonalBoardPage() {
  const project = usePersonalProject();
  // The view's own filters: the search bar never touches them, so the board keeps what it had.
  const [filters, setFilters] = useState<KanbanFilterState>(NO_FILTERS);

  // My board belongs to the user, not a workspace: its tags are the user's personal ones.
  return (
    <BoardScopeContext.Provider value="personal">
      <div className="flex h-full min-h-0 flex-col">
        <h1 className="sr-only">My board</h1>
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
    </BoardScopeContext.Provider>
  );
}

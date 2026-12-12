import { viewFilterKey } from "@powerscape/shared";
import { BoardScopeContext } from "../../lib/boardScope";
import { usePersonalProject } from "../../queries/usePersonalBoard";
import { useViewFilters } from "../../queries/useViewFilters";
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
  // The view's own filters, remembered for the user: the search bar never touches them.
  const [filters, setFilters] = useViewFilters(viewFilterKey.myBoard, "kanban");

  // Personal Board belongs to the user, not a workspace: its tags are the user's personal ones.
  return (
    <BoardScopeContext.Provider value="personal">
      <div className="flex h-full min-h-0 flex-col">
        <h1 className="sr-only">Personal Board</h1>
        <div className="relative min-h-0 flex-1">
          {project.data ? (
            <PhaseCanvas detail={project.data} personal filters={filters} onFiltersChange={setFilters} />
          ) : project.isError ? (
            <div className="p-6">
              <ErrorText error={project.error} />
            </div>
          ) : (
            <p className="p-6 text-zinc-400"><span data-bg-label>Loading…</span></p>
          )}
        </div>
      </div>
    </BoardScopeContext.Provider>
  );
}

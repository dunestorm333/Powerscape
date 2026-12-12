import { viewFilterKey } from "@powerscape/shared";
import { useMe } from "../../queries/useAuth";
import { useViewFilters } from "../../queries/useViewFilters";
import { useTeamBoard } from "../../queries/useTeamBoard";
import { PhaseCanvas } from "../projects/PhaseCanvas";
import { ErrorText } from "../shared/ui";

/**
 * The Team Board at /team-board: every unscheduled phase of the workspace on one canvas. The
 * board's own phases (a hidden shared project every member edits) come first, then each project's
 * unscheduled phases with a chip naming the project; those follow their project's rules and leave
 * the board once scheduled. Like Personal Board it has the workspace's tags and members, and no phase
 * dependency links, date ruler or project inspector.
 */
export function TeamBoardPage() {
  const project = useTeamBoard();
  // The view's own filters, remembered for the user: the search bar never touches them.
  const workspaceId = useMe().currentWorkspaceId;
  const [filters, setFilters] = useViewFilters(workspaceId === null ? null : viewFilterKey.teamBoard(workspaceId), "kanban");

  return (
    <div className="flex h-full min-h-0 flex-col">
      <h1 className="sr-only">Team Board</h1>
      <div className="relative min-h-0 flex-1">
        {project.data ? (
          <PhaseCanvas detail={project.data} teamBoard filters={filters} onFiltersChange={setFilters} />
        ) : project.isError ? (
          <div className="p-6">
            <ErrorText error={project.error} />
          </div>
        ) : (
          <p className="p-6 text-zinc-400"><span data-bg-label>Loading…</span></p>
        )}
      </div>
    </div>
  );
}

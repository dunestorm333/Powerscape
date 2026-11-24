import { viewFilterKey } from "@powerscape/shared";
import { useMe } from "../../queries/useAuth";
import { useViewFilters } from "../../queries/useViewFilters";
import { useTeamBoard } from "../../queries/useTeamBoard";
import { PhaseCanvas } from "../projects/PhaseCanvas";
import { ErrorText } from "../shared/ui";

/**
 * The Team board at /team-board: the phase canvas of the workspace's hidden shared project, like
 * My board but open to every member of the workspace, with the workspace's tags and members, and
 * without phase dependency links, the date ruler and the project inspector.
 */
export function TeamBoardPage() {
  const project = useTeamBoard();
  // The view's own filters, remembered for the user: the search bar never touches them.
  const workspaceId = useMe().currentWorkspaceId;
  const [filters, setFilters] = useViewFilters(workspaceId === null ? null : viewFilterKey.teamBoard(workspaceId), "kanban");

  return (
    <div className="flex h-full min-h-0 flex-col">
      <h1 className="sr-only">Team board</h1>
      <div className="relative min-h-0 flex-1">
        {project.data ? (
          <PhaseCanvas detail={project.data} teamBoard filters={filters} onFiltersChange={setFilters} />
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

import { createContext, useContext } from "react";

/**
 * Where a Kanban view's tasks live: a workspace (the roadmap's projects and the backlog) or
 * the signed-in user's own Personal Board, which belongs to no workspace. Personal Board uses the user's
 * personal task tags, and its links to tasks out of the viewer's sight point into other workspaces.
 */
export type BoardScope = "workspace" | "personal";

export const BoardScopeContext = createContext<BoardScope>("workspace");

export function useBoardScope(): BoardScope {
  return useContext(BoardScopeContext);
}

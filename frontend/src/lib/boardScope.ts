import { createContext, useContext } from "react";

/**
 * Where a Kanban view's tasks live: a workspace (the roadmap's projects and the shared backlog) or
 * the signed-in user's own My board, which belongs to no workspace. My board uses the user's
 * personal task tags, and its links to tasks out of the viewer's sight point into other workspaces.
 */
export type BoardScope = "workspace" | "personal";

export const BoardScopeContext = createContext<BoardScope>("workspace");

export function useBoardScope(): BoardScope {
  return useContext(BoardScopeContext);
}

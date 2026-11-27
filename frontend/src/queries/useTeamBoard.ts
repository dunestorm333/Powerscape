import { useQuery } from "@tanstack/react-query";
import { endpoints } from "../api/endpoints";

/** The current workspace's hidden Unscheduled project: the data behind the /unscheduled phase canvas. */
export const teamBoardKey = ["team-board"] as const;

export function useTeamBoard(opts: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: teamBoardKey, queryFn: endpoints.teamBoard, enabled: opts.enabled ?? true });
}

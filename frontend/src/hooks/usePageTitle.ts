import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { endpoints } from "../api/endpoints";
import { buildTitle, titleTarget } from "../lib/pageTitle";
import { useAppName } from "../queries/useAppConfig";
import { meQuery } from "../queries/useAuth";
import { backlogKey } from "../queries/useBacklog";
import { personalProjectKey } from "../queries/usePersonalBoard";
import { phaseKeys } from "../queries/usePhases";
import { projectKeys } from "../queries/useProjects";
import { workspacesQuery } from "../queries/useWorkspaces";

const FRESH = 30_000;

/**
 * Sets the browser tab's title from the route, the open task sheet and the current workspace. It
 * reads the same cached queries the views use, so renames (including live updates from other
 * viewers) show at once.
 * Used once, at the root, so every page gets its title in one place.
 */
export function usePageTitle() {
  const { pathname, search } = useRouterState({ select: (s) => ({ pathname: s.location.pathname, search: s.location.search }) });
  const target = titleTarget(pathname, search as { task?: unknown });
  const inApp = !target.auth;
  const wantsProject = inApp && target.tab === "roadmap" && target.projectId !== null;
  const wantsBoard = inApp && target.tab === "board" && target.taskId !== null;
  const wantsBacklog = inApp && target.tab === "backlog" && target.taskId !== null;

  const projects = useQuery({ queryKey: projectKeys.list(), queryFn: endpoints.projects, enabled: wantsProject });
  const personal = useQuery({ queryKey: personalProjectKey, queryFn: endpoints.personalProject, enabled: wantsBoard, staleTime: FRESH });
  const backlog = useQuery({ queryKey: backlogKey, queryFn: endpoints.backlog, enabled: wantsBacklog, staleTime: FRESH });

  const projectName = wantsProject ? projects.data?.projects.find((p) => p.id === target.projectId)?.name : undefined;
  // Tasks come from the project's phase list; a project the user can't see never has one.
  const phaseProjectId = wantsProject && target.taskId !== null && projectName ? target.projectId : wantsBoard ? (personal.data?.project.id ?? null) : null;
  const phases = useQuery({
    queryKey: phaseKeys.list(phaseProjectId ?? 0),
    queryFn: () => endpoints.phases(phaseProjectId!),
    enabled: phaseProjectId !== null,
    staleTime: FRESH,
  });

  const tasks = wantsBacklog ? backlog.data?.tasks : phaseProjectId === null ? undefined : phases.data?.tasks;
  // The current workspace's name ends the title in place of the app's.
  const me = useQuery({ ...meQuery, enabled: inApp });
  const workspaces = useQuery({ ...workspacesQuery, enabled: inApp && !!me.data });
  const workspaceName = workspaces.data?.find((w) => w.id === me.data?.currentWorkspaceId)?.name;
  const appName = useAppName();
  const title = buildTitle(target, { projectName, tasks, workspaceName, appName });
  useEffect(() => {
    document.title = title;
  }, [title]);
}

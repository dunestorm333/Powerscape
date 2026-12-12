import { DEFAULT_APP_NAME } from "@powerscape/shared";
import { PAGE_LABEL, pageTab } from "./pageTab";

/** The app's name when no custom one is set; the custom one comes in through buildTitle's names. */
export const APP_TITLE = DEFAULT_APP_NAME;

/** Titles of the pages outside the app shell, by the first path segment. */
const AUTH_TITLES: Record<string, string> = {
  login: "Sign in",
  "forgot-password": "Forgot password",
  reset: "Reset password",
  invite: "Accept invitation",
  "confirm-email": "Confirm email",
};

/** `a < b – Workspace`: the most specific part first, ending with the workspace (or the app's name). */
export function joinTitle(parts: readonly string[], suffix: string = APP_TITLE): string {
  return `${parts.join(" < ")} – ${suffix}`;
}

/** What the current URL points at, before any names are looked up. */
export interface TitleTarget {
  /** The auth page's own title, or null inside the app. */
  auth: string | null;
  tab: ReturnType<typeof pageTab>;
  /** The roadmap's project focus view. */
  projectId: number | null;
  /** The open task sheet's task id. */
  taskId: number | null;
}

function id(v: unknown): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Reads the URL: the pathname and the `task` search param (board and backlog). */
export function titleTarget(pathname: string, search: { task?: unknown }): TitleTarget {
  const segments = pathname.split("/").filter(Boolean);
  const auth = AUTH_TITLES[segments[0] ?? ""] ?? null;
  const tab = pageTab(pathname);
  if (!auth && segments[0] === "projects") {
    return { auth, tab, projectId: id(segments[1]), taskId: segments[2] === "tasks" ? id(segments[3]) : null };
  }
  const onSheetPage = tab === "board" || tab === "backlog";
  return { auth, tab, projectId: null, taskId: onSheetPage ? id(search.task) : null };
}

/** The slice of a task the title needs. */
export interface TitleTask {
  id: number;
  title: string;
  parentId: number | null;
}

/**
 * The tab title. Names that haven't loaded, or that the user can't see, are left out, so the
 * title falls back to the part above them and never shows an id.
 */
export function buildTitle(
  target: TitleTarget,
  names: { projectName?: string; tasks?: readonly TitleTask[]; workspaceName?: string; appName?: string },
): string {
  const appName = names.appName || APP_TITLE;
  if (target.auth) return joinTitle([target.auth], appName);
  // Inside the app the current workspace's name takes the place of the app's.
  const suffix = names.workspaceName || appName;
  const page = PAGE_LABEL[target.tab];
  const projectName = target.projectId === null ? undefined : names.projectName;
  const view = projectName ? [projectName, page] : [page];
  const task = target.taskId === null ? undefined : names.tasks?.find((t) => t.id === target.taskId);
  if (!task) return joinTitle(view, suffix);
  const parent = task.parentId === null ? undefined : names.tasks?.find((t) => t.id === task.parentId);
  const chain = parent ? [task.title, parent.title] : [task.title];
  // In a project the chain ends at the project; elsewhere at the page.
  return joinTitle([...chain, ...(projectName ? [projectName] : [page])], suffix);
}

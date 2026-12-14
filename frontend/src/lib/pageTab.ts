/** The top-level pages, switched from the sidebar. */
export type PageTab = "home" | "roadmap" | "board" | "backlog" | "team-board" | "team" | "archived" | "settings" | "profile";

/**
 * Which page a location belongs to. The roadmap tab also covers the project focus URLs
 * (/projects/…) because opening a project overlays it instead of navigating away;
 * anything else falls back to the roadmap. Used to key page transitions.
 */
export function pageTab(pathname: string): PageTab {
  const first = pathname.split("/")[1] ?? "";
  if (first === "unscheduled") return "team-board";
  if (first === "dashboard") return "home";
  if (first === "board" || first === "backlog" || first === "team-board" || first === "team" || first === "archived" || first === "settings" || first === "profile") return first;
  return "roadmap";
}

/** Each page's name, as the sidebar and the header breadcrumb show it. */
export const PAGE_LABEL: Record<PageTab, string> = {
  home: "Home",
  roadmap: "Roadmap",
  board: "Personal Board",
  backlog: "Backlog",
  "team-board": "Team Board",
  team: "Team",
  archived: "Archived",
  settings: "Settings",
  profile: "Profile",
};

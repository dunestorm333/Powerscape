/** The top-level pages, switched from the sidebar (PROJECT_PLAN.md §5.5). */
export type PageTab = "roadmap" | "board" | "backlog" | "team" | "archived" | "settings" | "profile";

/**
 * Which page a location belongs to. The roadmap tab also covers the project focus URLs
 * (/projects/…) because opening a project overlays it instead of navigating away (§5.5);
 * anything else falls back to the roadmap. Used to key page transitions.
 */
export function pageTab(pathname: string): PageTab {
  const first = pathname.split("/")[1] ?? "";
  if (first === "board" || first === "backlog" || first === "team" || first === "archived" || first === "settings" || first === "profile") return first;
  return "roadmap";
}

import { useParams } from "@tanstack/react-router";
import { AnimatePresence } from "motion/react";
import { ProjectFocusOverlay } from "../projects/ProjectFocusOverlay";
import { TimelineView } from "./TimelineView";
import { useHasNoWorkspace } from "../../queries/useWorkspaces";
import { NoWorkspaceState } from "../workspaces/NoWorkspaceState";

/**
 * The roadmap tab. The timeline stays mounted under project URLs: opening a project shows it as
 * a focus panel over the (defocused) roadmap rather than navigating to another page.
 */
export function RoadmapPage() {
  if (useHasNoWorkspace()) return <NoWorkspaceState page="roadmap" />;
  return <Roadmap />;
}

function Roadmap() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const focused = projectId ? Number(projectId) : null;
  return (
    <>
      <TimelineView />
      <AnimatePresence>
        {/* Keyed per project so forms reset and switching projects zooms out and back in. */}
        {focused !== null && <ProjectFocusOverlay key={focused} projectId={focused} />}
      </AnimatePresence>
    </>
  );
}

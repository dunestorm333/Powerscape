import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";
import { crossFade, pageIn } from "../../../lib/animations";
import { projectColor } from "../../../lib/projectColor";

/** How a project's box fades: solid along its top, gone a little way down. */
const GROUP_FADE = "linear-gradient(to bottom, black 0, black 12px, transparent 140px)";

/**
 * One project's unscheduled phases on Unscheduled, in a box named after the project. The name
 * opens the project; its phases are scheduled there. In rows the box is only as wide as its phases
 * (up to the whole line), so boxes and unlinked phases pack side by side and wrap like the phases do.
 */
export function ProjectGroup({
  project,
  rows,
  onOpen,
  children,
}: {
  project: { id: number; name: string; color: string | null };
  rows: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <section
      data-phase-group={project.id}
      aria-label={`Project ${project.name}`}
      className={`relative flex shrink-0 gap-6 px-4 pt-11 pb-4 ${rows ? "max-w-full flex-wrap content-start items-start" : "min-h-0"}`}
    >
      {/* The box is drawn at the top only: its outline and tint fade to nothing further down, so the
          groups frame their columns without boxing the board in. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-2xl border border-zinc-600 bg-zinc-800/25"
        style={{ maskImage: GROUP_FADE, WebkitMaskImage: GROUP_FADE }}
      />
      <header className="absolute inset-x-4 top-2.5 flex min-w-0">
        <button
          type="button"
          onClick={onOpen}
          title={`${project.name}: open the project, where its phases are scheduled`}
          className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-950/60 px-2.5 py-0.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:text-white"
        >
          <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: projectColor({ color: project.color }) }} />
          <span className="truncate">{project.name}</span>
        </button>
      </header>
      {children}
    </section>
  );
}

/**
 * Shown on Unscheduled while one of a project's phases is dragged: dropping it here (or anywhere
 * outside the boxes) takes it out of its project. `over` lights it while the drag is over it.
 */
export function LeaveProjectZone({
  project,
  rows,
  over,
  motionReduced,
}: {
  project: { name: string } | null;
  rows: boolean;
  over: boolean;
  motionReduced: boolean;
}) {
  return (
    <AnimatePresence>
      {project && (
        <motion.div
          key="leave-project"
          data-leave-project
          initial={motionReduced ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, transition: crossFade }}
          transition={motionReduced ? crossFade : pageIn}
          className={`flex shrink-0 items-center justify-center rounded-xl border-2 border-dashed p-4 text-center text-xs transition-colors ${
            rows ? "h-20 w-full" : "w-44 self-stretch"
          } ${over ? "border-indigo-400 bg-indigo-500/10 text-indigo-200" : "border-zinc-700 text-zinc-500"}`}
        >
          <span className="max-w-full">
            Drop here to take it out of <strong className="break-words">{project.name}</strong>
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

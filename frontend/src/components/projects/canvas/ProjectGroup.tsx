import { AnimatePresence, motion } from "motion/react";
import type { ComponentProps, ReactNode } from "react";
import { crossFade, pageIn } from "../../../lib/animations";
import { projectColor } from "../../../lib/projectColor";

/** How a group's box fades: solid along its top, gone a little way down. */
const GROUP_FADE = "linear-gradient(to bottom, black 0, black 12px, transparent 140px)";

/**
 * A labelled box around a run of Team Board phases. The box is drawn at the top only: its outline and
 * tint fade to nothing further down, so the groups frame their columns without boxing the board in.
 * In rows the box is only as wide as its phases (up to the whole line), so boxes pack side by side
 * and wrap like the phases do.
 */
function GroupBox({ rows, label, children, ...attrs }: { rows: boolean; label: ReactNode; children: ReactNode } & ComponentProps<"section">) {
  return (
    <section {...attrs} className={`relative flex shrink-0 gap-5 px-4 pt-11 pb-4 ${rows ? "max-w-full flex-wrap content-start items-start" : "min-h-0 items-start self-stretch"}`}>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-2xl border border-zinc-600 bg-zinc-800/25"
        style={{ maskImage: GROUP_FADE, WebkitMaskImage: GROUP_FADE }}
      />
      <header className="absolute inset-x-4 top-2.5 flex min-w-0">{label}</header>
      {children}
    </section>
  );
}

const GROUP_CHIP = "inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-950/60 px-2.5 py-0.5 text-xs font-medium text-zinc-200";

/**
 * One project's unscheduled phases on Team Board, in a box named after the project. The name
 * opens the project; its phases are scheduled there.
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
    <GroupBox
      data-phase-group={project.id}
      aria-label={`Project ${project.name}`}
      rows={rows}
      label={
        <button
          type="button"
          onClick={onOpen}
          title={`Open ${project.name}`}
          data-bg-solid
          className={`${GROUP_CHIP} transition-colors hover:border-zinc-500 hover:text-white`}
        >
          <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: projectColor({ color: project.color }) }} />
          <span className="truncate">{project.name}</span>
        </button>
      }
    >
      {children}
    </GroupBox>
  );
}

/**
 * Team Board's own phases (those with no project), boxed like a project's so every phase on the
 * board sits at the same depth and reads the same. Not a `data-phase-group`: a project's phase
 * dropped in its blank space still leaves its project, as it would anywhere outside the projects.
 */
export function BoardGroup({ rows, children }: { rows: boolean; children: ReactNode }) {
  return (
    <GroupBox data-board-group="" aria-label="Team Board phases" rows={rows} label={<span data-bg-solid className={GROUP_CHIP}>Team Board</span>}>
      {children}
    </GroupBox>
  );
}

/**
 * Shown on Team Board while one of a project's phases is dragged: dropping it here (or anywhere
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

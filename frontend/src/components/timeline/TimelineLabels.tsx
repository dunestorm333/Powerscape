import { AnimatePresence, motion } from "motion/react";
import type { ComponentProps, ReactNode } from "react";
import type { ProjectListItemDTO } from "@powerscape/shared";
import { crossFade } from "../../lib/animations";
import { projectColor } from "../../lib/projectColor";
import type { layoutRows } from "../../lib/timelineRows";
import { LabelColumnHandle } from "./LabelColumnHandle";

type Layout = ReturnType<typeof layoutRows>;
type Row = NonNullable<ReturnType<Layout["byId"]["get"]>>;

/**
 * The roadmap's sticky label column: a label per project, or, when collapsed, a dot per project.
 * Collapsing swaps the labels for the dots; each set fades out before the other fades in.
 */
export function TimelineLabels({
  projects,
  layout,
  collapsed,
  labelW,
  labelSlide,
  labelHandle,
  renderLabel,
}: {
  projects: ProjectListItemDTO[];
  layout: Layout;
  collapsed: boolean;
  labelW: number;
  /** The column's width transition classes. */
  labelSlide: string;
  labelHandle: ComponentProps<typeof LabelColumnHandle>;
  /** One project's full label (a ProjectLabel). */
  renderLabel: (project: ProjectListItemDTO, row: Row) => ReactNode;
}) {
  return (
    <div
      data-roadmap-labels
      data-timeline-sticky
      className={`sticky left-0 z-10 border-r border-zinc-800 bg-zinc-950 ${labelSlide} ${collapsed ? "overflow-hidden" : ""}`}
      style={{ width: labelW, minWidth: labelW }}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={collapsed ? "dots" : "labels"}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={crossFade}
        >
          {collapsed
            ? projects.map((p) => (
                <div key={p.id} className="flex justify-center pt-4" style={{ height: layout.byId.get(p.id)!.height }}>
                  <span aria-hidden title={p.name} className="size-2.5 rounded-full" style={{ backgroundColor: projectColor(p) }} />
                  <span className="sr-only">{p.name}</span>
                </div>
              ))
            : projects.map((p) => renderLabel(p, layout.byId.get(p.id)!))}
        </motion.div>
      </AnimatePresence>
      <LabelColumnHandle {...labelHandle} focusable={false} />
    </div>
  );
}

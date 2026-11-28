import type { DependencyDTO, ProjectListItemDTO } from "@powerscape/shared";
import { motion, type Transition } from "motion/react";
import { crossFade, instant } from "../../lib/animations";
import { pointAlong } from "../../lib/phaseChain";
import { canChainProject, canLinkProject, chainCount } from "../../lib/projectChain";
import { blockHeight, type layoutRows } from "../../lib/timelineRows";
import type { Scale } from "../../lib/timelineScale";
import { ChainBreak, ChainDrag } from "../projects/chain";
import { DependencyChain } from "./DependencyChain";
import { ChainLinkGlyph, ProjectChainHandle, ProjectChainTarget } from "./ProjectChains";
import type { DisplayDates, DragState } from "./useSchedulePreview";
import type { useProjectChains } from "./useProjectChains";

type Layout = ReturnType<typeof layoutRows>;
type Chains = ReturnType<typeof useProjectChains>;

/** The links between projects, drawn under the bars. Hidden chains fade out and stop taking the pointer. */
export function DependencyChainLayer({
  dependencies,
  byId,
  layout,
  scale,
  display,
  hideChains,
  instantly,
  hoverChain,
}: {
  dependencies: DependencyDTO[];
  byId: Map<number, ProjectListItemDTO>;
  layout: Layout;
  scale: Scale;
  display: (p: ProjectListItemDTO) => DisplayDates;
  hideChains: boolean;
  /** Links jump into place (a bar is being dragged, or motion is paused). */
  instantly: boolean;
  hoverChain: Chains["hoverChain"];
}) {
  // Hidden chains fade out and stop taking the pointer; the links still hold the dates.
  return (
    <motion.g
      data-chains={hideChains ? "hidden" : "shown"}
      initial={false}
      animate={{ opacity: hideChains ? 0 : 1 }}
      transition={crossFade}
      style={{ pointerEvents: hideChains ? "none" : "auto" }}
    >
    {dependencies.map((d) => {
      const pred = byId.get(d.sourceProjectId);
      const succ = byId.get(d.targetProjectId);
      if (!pred || !succ || !layout.byId.has(pred.id) || !layout.byId.has(succ.id)) return null;
      const a = scale.bar(display(pred).start, display(pred).end);
      const b = scale.bar(display(succ).start, display(succ).end);
      return (
        <DependencyChain
          key={d.id}
          dependency={d}
          predX={a.x}
          predWidth={a.width}
          succX={b.x}
          succWidth={b.width}
          y1={layout.byId.get(pred.id)!.barCenter}
          y2={layout.byId.get(succ.id)!.barCenter}
          instantly={instantly}
          onHover={(on) => hoverChain(d.id, on)}
        />
      );
    })}
    </motion.g>
  );
}

/**
 * Drawn over the bars: each link's glyph (with Remove), the drop targets while a chain is dragged,
 * and each linkable bar's chain handle.
 */
export function ChainOverlayLayer({
  chains,
  projects,
  dependencies,
  byId,
  layout,
  scale,
  display,
  hideChains,
  drag,
  locked,
  rowTransition,
}: {
  chains: Chains;
  projects: ProjectListItemDTO[];
  dependencies: DependencyDTO[];
  byId: Map<number, ProjectListItemDTO>;
  layout: Layout;
  scale: Scale;
  display: (p: ProjectListItemDTO) => DisplayDates;
  hideChains: boolean;
  drag: DragState | null;
  locked: boolean;
  rowTransition: Transition;
}) {
  const { chain, chainTargets, hoverLink, hoverChain, nameOf, unlink, routes, startChain } = chains;
  return (
    <>
    {/* Chains: link glyphs, drop targets while one is dragged, and each linkable bar's handle. */}
    {!chain &&
      !hideChains &&
      dependencies.map((d) => {
        const pred = byId.get(d.sourceProjectId);
        const succ = byId.get(d.targetProjectId);
        const link = routes.get(d.id);
        if (!pred || !succ || !link || !canLinkProject(pred) || !canLinkProject(succ)) return null;
        const mid = pointAlong(link.route, 0.5);
        return (
          <ChainLinkGlyph
            key={`l${d.id}`}
            x={mid.x}
            y={mid.y}
            transition={drag !== null ? instant : rowTransition}
            visible={hoverLink === d.id}
            onHover={(on) => hoverChain(d.id, on)}
            label={`${succ.name} waits on ${pred.name}`}
            onRemove={() => unlink(d)}
          />
        );
      })}
    {chain &&
      projects.map((p) => {
        const reason = chainTargets?.get(p.id);
        if (reason === undefined || p.id === chain.sourceId) return null;
        const row = layout.byId.get(p.id)!;
        const g = scale.bar(display(p).start, display(p).end);
        const over = chain.overId === p.id;
        return (
          <ProjectChainTarget
            key={`t${p.id}`}
            x={g.x}
            y={row.barTop}
            width={g.width}
            height={blockHeight(row)}
            state={reason === null ? (over ? "over" : "open") : over ? "blocked-over" : "blocked"}
            label={reason === null ? `Waits on ${nameOf(chain.sourceId)}` : reason}
          />
        );
      })}
    {/* Linking can shift dates, so the chain handles are only offered while unlocked, and
        not while the chains are hidden. */}
    {!drag?.moved &&
      !locked &&
      !hideChains &&
      projects.filter(canChainProject).map((p) => {
        const g = scale.bar(display(p).start, display(p).end);
        return (
          <ProjectChainHandle
            key={`h${p.id}`}
            projectId={p.id}
            name={p.name}
            x={g.x + g.width}
            y={layout.byId.get(p.id)!.barCenter}
            transition={rowTransition}
            active={chain?.sourceId === p.id}
            chained={chainCount(p.id, dependencies)}
            onStart={(pointer) => startChain(p.id, pointer)}
          />
        );
      })}
    </>
  );
}

/** The chain being dragged (until its retract or connect animation ends), and links breaking apart. */
export function ChainAnimations({ chains }: { chains: Chains }) {
  const { chainRun, chainTargeting, setChain, setChainRun, linkTo, breaks, setBreaks } = chains;
  return (
    <>
    {chainRun && (
      <ChainDrag
        key={chainRun.key}
        sourceId={chainRun.sourceId}
        targeting={chainTargeting}
        start={chainRun.start}
        onOver={(overId) => setChain((c) => (c && c.overId !== overId ? { ...c, overId } : c))}
        onDrop={linkTo}
        onDone={() => {
          setChain(null);
          setChainRun(null);
        }}
      />
    )}
    {breaks.map((b) => (
      <ChainBreak key={b.key} path={b.path} at={b.at} tone="metal" onDone={() => setBreaks((all) => all.filter((x) => x !== b))} />
    ))}
    </>
  );
}

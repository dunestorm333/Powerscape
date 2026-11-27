import { Ban, Link2, Unlink, X } from "lucide-react";
import { motion, type Transition } from "motion/react";
import type { PointerEvent } from "react";
import { Menu } from "../shared/Menu";

/**
 * The chain handle on a roadmap bar: a small port on the bar's right edge, where its
 * finish → start chain attaches. Editors press and drag it onto another bar to make that project
 * wait on this one. A project can lead on to several, so the handle stays ready after each link;
 * it fills in once the project has one. Like the phase handles, it isn't focusable: the
 * Dependencies card is the keyboard route.
 */
export function ProjectChainHandle({
  projectId,
  name,
  x,
  y,
  transition,
  active,
  chained,
  onStart,
}: {
  projectId: number;
  name: string;
  /** The bar's right edge and vertical centre. */
  x: number;
  y: number;
  transition: Transition;
  /** A chain is being dragged from this handle. */
  active: boolean;
  /** How many projects this one already leads on to. */
  chained: number;
  onStart: (pointer: { x: number; y: number }) => void;
}) {
  return (
    <motion.g
      data-project-chain-handle={projectId}
      initial={false}
      animate={{ x, y }}
      transition={transition}
      className={`group cursor-grab active:cursor-grabbing ${active ? "" : "opacity-60 hover:opacity-100"}`}
      style={{ touchAction: "none" }}
      onPointerDown={(e: PointerEvent<SVGGElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        onStart({ x: e.clientX, y: e.clientY });
      }}
      aria-hidden
    >
      <title>
        {chained > 0
          ? `Drag to another project that waits on ${name} (${chained} already ${chained === 1 ? "does" : "do"})`
          : `Drag to a project that waits on ${name}`}
      </title>
      {/* A larger invisible hit area, so the small port is easy to grab. */}
      <circle r={12} fill="transparent" />
      <circle
        r={7.5}
        className={`stroke-1 transition-colors ${
          active
            ? "fill-indigo-500 stroke-indigo-300"
            : chained > 0
              ? "fill-zinc-700 stroke-zinc-500 group-hover:stroke-zinc-300"
              : "fill-zinc-900 stroke-zinc-500 group-hover:stroke-zinc-300"
        }`}
      />
      <Link2 x={-4.5} y={-4.5} size={9} strokeWidth={2.5} className={active ? "text-white" : "text-zinc-300"} />
    </motion.g>
  );
}

/**
 * How a bar shows while a chain is dragged: projects it can link to are outlined (solid under the
 * pointer, with "Waits on …"), and the others are dimmed, with the reason under the pointer.
 */
export function ProjectChainTarget({
  x,
  y,
  width,
  height,
  state,
  label,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  state: "open" | "over" | "blocked" | "blocked-over";
  label: string | null;
}) {
  const blocked = state === "blocked" || state === "blocked-over";
  return (
    <g pointerEvents="none">
      {blocked ? (
        <rect x={x} y={y} width={width} height={height} rx={7} className="fill-zinc-950/60" />
      ) : (
        <rect
          x={x - 2}
          y={y - 2}
          width={width + 4}
          height={height + 4}
          rx={9}
          fill="none"
          className={state === "over" ? "stroke-indigo-400" : "stroke-indigo-400/50"}
          strokeWidth={state === "over" ? 2 : 1.25}
          strokeDasharray={state === "over" ? undefined : "4 3"}
        />
      )}
      {label && (state === "over" || state === "blocked-over") && (
        <foreignObject x={x} y={y - 26} width={Math.max(width, 260)} height={22}>
          <span
            className={`inline-flex max-w-full items-center gap-1 truncate rounded-full px-2 py-0.5 text-xs shadow ${
              blocked ? "bg-zinc-800 text-zinc-300 ring-1 ring-zinc-700" : "bg-indigo-500 font-medium text-white"
            }`}
          >
            {blocked ? <Ban size={11} className="shrink-0" aria-hidden /> : <Link2 size={11} className="shrink-0" aria-hidden />}
            <span className="truncate">{label}</span>
          </span>
        </foreignObject>
      )}
    </g>
  );
}

/**
 * The break button (an unlink glyph) at the middle of a roadmap or task chain, for editors: shown while the
 * chain or the glyph is hovered or focused, and opening a menu with **Remove link**. Drawn above
 * the bars, since a chain often passes under one.
 */
export function ChainLinkGlyph({
  x,
  y,
  transition,
  visible,
  label,
  onRemove,
  onHover,
}: {
  x: number;
  y: number;
  transition: Transition;
  /** Shown, and only then under the pointer, so a hidden glyph never takes a click meant for a bar. */
  visible: boolean;
  onHover: (hovering: boolean) => void;
  /** "B waits on A". */
  label: string;
  onRemove: () => void;
}) {
  return (
    <motion.g
      initial={false}
      animate={{ x, y }}
      transition={transition}
      style={{ pointerEvents: visible ? "auto" : "none" }}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
    >
      <foreignObject x={-9} y={-9} width={18} height={18} className="overflow-visible">
        <Menu
          label={`${label}. Link actions`}
          trigger={
            <span
              className={`flex h-[18px] w-[18px] items-center justify-center rounded-full bg-zinc-900 text-zinc-300 ring-1 ring-zinc-600 transition-[opacity,transform] duration-150 hover:scale-125 hover:opacity-100 motion-reduce:transition-none ${
                visible ? "opacity-100" : "opacity-0"
              }`}
            >
              <Unlink size={10} strokeWidth={2.5} aria-hidden />
            </span>
          }
          className="block rounded-full focus-visible:[&>span]:opacity-100 aria-expanded:[&>span]:opacity-100"
          items={[{ heading: label }, { label: "Remove link", icon: <X size={14} />, danger: true, onSelect: onRemove }]}
        />
      </foreignObject>
    </motion.g>
  );
}

import type { TaskDTO } from "@powerscape/shared";
import { Link2 } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { create } from "zustand";
import { instant } from "../../lib/animations";
import { cubicAt, sampleCubic, type Cubic, type Point } from "../../lib/phaseChain";
import { ChainLinkGlyph, ProjectChainTarget } from "../timeline/ProjectChains";
import { useCanvas } from "./canvasContext";
import { centreOf, ChainBreak, ChainDrag, type ChainTargeting } from "./chain";
import { CHAIN_PITCH, ChainPath } from "./chain/ChainLinkShape";
import { useBlockerLinks } from "./SheetBlockers";

/** A blocker chain being dragged out of a card's header handle. */
interface Run {
  key: number;
  sourceId: number;
  start: Point;
}

const useBlockerChain = create<{ run: Run | null; overId: number | null; set: (s: { run?: Run | null; overId?: number | null }) => void }>((set) => ({
  run: null,
  overId: null,
  set: (s) => set(s),
}));

/** A chain that rests between two tasks: amber while the blocker is open, the roadmap's metal once it's done. */
const TONES = {
  open: { light: "#fbbf24", dark: "#92400e" },
  done: { light: "var(--color-zinc-400)", dark: "var(--color-zinc-800)" },
};

/** Distance from the top of a card to its title row, where chains attach. */
const ANCHOR_Y = 18;

/**
 * The chain handle in a card's header, for editors: press and drag it onto another task to make
 * that task wait on this one, with the same chain as the roadmap's project links. The task sheet's
 * Blockers picker is the keyboard route, so the handle isn't focusable.
 */
export function BlockerHandle({ task }: { task: TaskDTO }) {
  const c = useCanvas();
  const run = useBlockerChain((s) => s.run);
  const set = useBlockerChain((s) => s.set);
  if (!c.canEdit) return null;
  const active = run?.sourceId === task.id;

  function onPointerDown(e: PointerEvent<HTMLSpanElement>) {
    if (e.button !== 0 || run) return;
    // Keeps the card's own drag (moving it) from starting.
    e.preventDefault();
    e.stopPropagation();
    set({ run: { key: Date.now(), sourceId: task.id, start: { x: e.clientX, y: e.clientY } }, overId: null });
  }

  return (
    <span
      data-blocker-handle={task.id}
      title={`Drag onto a task that waits on “${task.title}”`}
      aria-hidden
      draggable={false}
      onPointerDown={onPointerDown}
      onClick={(e) => e.stopPropagation()}
      className={`shrink-0 cursor-grab touch-none rounded p-0.5 transition-[color,background-color,opacity] active:cursor-grabbing ${
        active ? "bg-indigo-500/20 text-indigo-300 opacity-100" : "text-zinc-500 opacity-70 group-hover:opacity-100 hover:bg-zinc-800 hover:text-zinc-200"
      }`}
    >
      <Link2 size={16} />
    </span>
  );
}

/** The card (or sub-task row) element of a task on the canvas. */
function taskElement(root: HTMLElement, id: number): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-subtask-row="${id}"]`) ?? root.querySelector<HTMLElement>(`[data-card-id="${id}"]`);
}

/** The task under a screen point: a sub-task row before the card it sits in. */
function taskAt(p: Point): number | null {
  for (const el of document.elementsFromPoint(p.x, p.y)) {
    const hit = el.closest("[data-subtask-row]") ?? el.closest("[data-card-id]");
    if (hit) return Number(hit.getAttribute("data-subtask-row") ?? hit.getAttribute("data-card-id"));
  }
  return null;
}

const clips = new WeakMap<Element, boolean>();
/** Whether `p` shows inside every scrolling box between `el` and `root`: a card scrolled out of its column hides its chains. */
function shows(el: HTMLElement, root: HTMLElement, p: Point): boolean {
  for (let a = el.parentElement; a && a !== root.parentElement; a = a.parentElement) {
    let clipping = clips.get(a);
    if (clipping === undefined) {
      const s = getComputedStyle(a);
      clipping = s.overflowX !== "visible" || s.overflowY !== "visible";
      clips.set(a, clipping);
    }
    if (!clipping) continue;
    const r = a.getBoundingClientRect();
    if (p.x < r.left - 1 || p.x > r.right + 1 || p.y < r.top - 1 || p.y > r.bottom + 1) return false;
  }
  return true;
}

/**
 * The curve between two tasks, in overlay coordinates: from the blocker's right edge to the
 * waiting task's left edge, the other way round when it lies to the left, and out of both right
 * edges when one sits under the other.
 */
function curveBetween(a: DOMRect, b: DOMRect, o: DOMRect): Cubic {
  const y1 = a.top - o.top + ANCHOR_Y;
  const y2 = b.top - o.top + ANCHOR_Y;
  const L = (r: DOMRect) => r.left - o.left;
  const R = (r: DOMRect) => r.right - o.left;
  if (L(b) >= R(a) - 8) {
    const k = Math.max(20, Math.min(80, (L(b) - R(a)) / 2 + 16));
    return { p0: { x: R(a), y: y1 }, c1: { x: R(a) + k, y: y1 }, c2: { x: L(b) - k, y: y2 }, p3: { x: L(b), y: y2 } };
  }
  if (R(b) <= L(a) + 8) {
    const k = Math.max(20, Math.min(80, (L(a) - R(b)) / 2 + 16));
    return { p0: { x: L(a), y: y1 }, c1: { x: L(a) - k, y: y1 }, c2: { x: R(b) + k, y: y2 }, p3: { x: R(b), y: y2 } };
  }
  const x = Math.max(R(a), R(b)) + 28;
  return { p0: { x: R(a), y: y1 }, c1: { x, y: y1 }, c2: { x, y: y2 }, p3: { x: R(b), y: y2 } };
}

interface DrawnLink {
  key: string;
  blockerId: number;
  blockedId: number;
  curve: Cubic;
  open: boolean;
}

interface TargetBox {
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Why `targetId` can't wait on `sourceId`, or null when it can. */
function refusal(sourceId: number, targetId: number, tasks: readonly TaskDTO[]): string | null {
  if (targetId === sourceId) return "the chain starts here";
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const target = byId.get(targetId);
  const source = byId.get(sourceId);
  if (!target || !source) return "not on this board";
  if (target.blockedBy.some((b) => b.taskId === sourceId)) return `already waits on “${source.title}”`;
  // A loop: the source already waits on the target, directly or through other tasks here.
  const seen = new Set<number>();
  const stack = [sourceId];
  while (stack.length > 0) {
    const t = byId.get(stack.pop()!);
    for (const b of t?.blockedBy ?? []) {
      if (b.taskId === targetId) return `“${source.title}” already waits on it`;
      if (!seen.has(b.taskId)) {
        seen.add(b.taskId);
        stack.push(b.taskId);
      }
    }
  }
  return null;
}

/**
 * Blocker links between the tasks on a board, drawn as the roadmap draws project links: a small
 * taut chain from the blocker to the task waiting on it, with a glyph (Remove link) that shows
 * while either task or the glyph is hovered. A removed link breaks apart. While a chain is dragged
 * from a card's header handle, the tasks it can link to are outlined and the others dimmed.
 * Lies over `scroller` (place it in the scroller's positioned parent) and follows the cards as
 * they move or scroll; links to tasks on other boards aren't drawn.
 */
export function BlockerChains({ scroller }: { scroller: HTMLElement | null }) {
  const c = useCanvas();
  const reduced = useReducedMotion() ?? false;
  const links = useBlockerLinks();
  const run = useBlockerChain((s) => s.run);
  const overId = useBlockerChain((s) => s.overId);
  const set = useBlockerChain((s) => s.set);
  const overlay = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<DrawnLink[]>([]);
  const [targets, setTargets] = useState<TargetBox[]>([]);
  const [hoverTask, setHoverTask] = useState<number | null>(null);
  const [hoverGlyph, setHoverGlyph] = useState<string | null>(null);

  // Every link with both tasks on this board.
  const onBoard = new Set(c.tasks.map((t) => t.id));
  const pairs = c.tasks.flatMap((t) =>
    t.blockedBy.filter((b) => onBoard.has(b.taskId)).map((b) => ({ key: `${b.taskId}>${t.id}`, blockerId: b.taskId, blockedId: t.id, open: !b.done })),
  );
  const pairsKey = pairs.map((p) => `${p.key}${p.open ? "o" : "d"}`).join(",");
  const latest = useRef({ pairs, dragging: run !== null });
  latest.current = { pairs, dragging: run !== null };

  // Re-measured every frame while there is something to draw, so chains follow cards as they
  // animate, reflow and scroll. State only changes when the geometry does.
  useLayoutEffect(() => {
    if (!scroller || (pairs.length === 0 && !run)) {
      setDrawn([]);
      setTargets([]);
      return;
    }
    let raf = 0;
    let lastKey = "";
    const tick = () => {
      const o = overlay.current?.getBoundingClientRect();
      if (o) {
        const next: DrawnLink[] = [];
        for (const p of latest.current.pairs) {
          const a = taskElement(scroller, p.blockerId);
          const b = taskElement(scroller, p.blockedId);
          if (!a || !b) continue;
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          if (!shows(a, scroller, { x: ra.left + ra.width / 2, y: ra.top + ANCHOR_Y }) || !shows(b, scroller, { x: rb.left + rb.width / 2, y: rb.top + ANCHOR_Y })) continue;
          next.push({ ...p, curve: curveBetween(ra, rb, o) });
        }
        const boxes: TargetBox[] = [];
        if (latest.current.dragging) {
          for (const el of scroller.querySelectorAll<HTMLElement>("[data-card-id], [data-subtask-row]")) {
            const r = el.getBoundingClientRect();
            if (!shows(el, scroller, { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, ANCHOR_Y) })) continue;
            const id = Number(el.getAttribute("data-subtask-row") ?? el.getAttribute("data-card-id"));
            boxes.push({ id, x: r.left - o.left, y: r.top - o.top, width: r.width, height: r.height });
          }
        }
        const key = JSON.stringify([next.map((l) => [l.key, l.open, l.curve]), boxes]);
        if (key !== lastKey) {
          lastKey = key;
          setDrawn(next);
          setTargets(boxes);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [scroller, pairsKey, run]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hovering a task shows the glyphs of its chains.
  useEffect(() => {
    if (!scroller) return;
    const over = (e: globalThis.PointerEvent) => {
      const hit = (e.target as Element | null)?.closest?.("[data-subtask-row], [data-card-id]");
      setHoverTask(hit ? Number(hit.getAttribute("data-subtask-row") ?? hit.getAttribute("data-card-id")) : null);
    };
    const leave = () => setHoverTask(null);
    scroller.addEventListener("pointerover", over);
    scroller.addEventListener("pointerleave", leave);
    return () => {
      scroller.removeEventListener("pointerover", over);
      scroller.removeEventListener("pointerleave", leave);
    };
  }, [scroller]);

  // A link removed while both its tasks are still here breaks apart where it was drawn.
  const shown = useRef(new Map<string, DrawnLink>());
  const [breaks, setBreaks] = useState<{ key: number; path: Point[]; at: Point; open: boolean }[]>([]);
  useEffect(() => {
    const o = overlay.current?.getBoundingClientRect();
    if (reduced || !o) return;
    const now = new Set(pairs.map((p) => p.key));
    const toScreen = (p: Point) => ({ x: p.x + o.left, y: p.y + o.top });
    const broken = [...shown.current.values()]
      .filter((l) => !now.has(l.key) && onBoard.has(l.blockerId) && onBoard.has(l.blockedId))
      .map((l, i) => ({ key: performance.now() + i, path: sampleCubic(l.curve, 3).map(toScreen), at: toScreen(cubicAt(l.curve, 0.5)), open: l.open }));
    if (broken.length > 0) setBreaks((all) => [...all, ...broken]);
    // Runs when the links change; the curves are those drawn before.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairsKey]);
  useEffect(() => {
    shown.current = new Map(drawn.map((l) => [l.key, l]));
  });

  const titleOf = (id: number) => c.findTask(id)?.title ?? "another task";
  const sourceId = run?.sourceId ?? null;

  const targeting: ChainTargeting = {
    anchor: () => (run ? centreOf(`[data-blocker-handle="${run.sourceId}"]`) : null),
    targetAt: taskAt,
    // Snaps to the target's title row, on the side facing the handle.
    snapPoint: (id, from) => {
      const el = scroller && taskElement(scroller, id);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2 >= from.x ? r.left : r.right, y: r.top + ANCHOR_Y };
    },
    canLink: (id) => sourceId !== null && refusal(sourceId, id, c.tasks) === null,
    scroller: () => scroller,
  };

  async function linkTo(targetId: number): Promise<"applied" | "cancelled"> {
    const source = sourceId === null ? undefined : c.findTask(sourceId);
    const target = c.findTask(targetId);
    set({ overId: null });
    if (!source || !target) return "cancelled";
    return (await links.add(target, source)) ? "applied" : "cancelled";
  }

  return (
    <>
      <div ref={overlay} aria-hidden={drawn.length === 0 && !run} className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        <svg className={`absolute inset-0 h-full w-full overflow-visible transition-opacity duration-200 ${run ? "opacity-60" : ""}`}>
          {drawn.map((l) => {
            const tone = l.open ? TONES.open : TONES.done;
            return (
              <g key={l.key} data-blocker-chain={l.key}>
                <ChainPath points={sampleCubic(l.curve, CHAIN_PITCH)} light={tone.light} dark={tone.dark} />
                {[l.curve.p0, l.curve.p3].map((p, i) => (
                  <circle key={i} cx={p.x} cy={p.y} r={2.4} fill={tone.dark} stroke={tone.light} strokeWidth={1.2} />
                ))}
              </g>
            );
          })}
          {run &&
            targets.map((t) => {
              if (t.id === sourceId) return null;
              const reason = refusal(sourceId!, t.id, c.tasks);
              const over = overId === t.id;
              return (
                <ProjectChainTarget
                  key={t.id}
                  x={t.x}
                  y={t.y}
                  width={t.width}
                  height={t.height}
                  state={reason === null ? (over ? "over" : "open") : over ? "blocked-over" : "blocked"}
                  label={reason === null ? `Waits on “${titleOf(sourceId!)}”` : reason}
                />
              );
            })}
          {!run &&
            c.canEdit &&
            drawn.map((l) => {
              const mid = cubicAt(l.curve, 0.5);
              const label = `“${titleOf(l.blockedId)}” waits on “${titleOf(l.blockerId)}”`;
              const blocked = c.findTask(l.blockedId);
              const ref = blocked?.blockedBy.find((b) => b.taskId === l.blockerId);
              return (
                <ChainLinkGlyph
                  key={l.key}
                  x={mid.x}
                  y={mid.y}
                  transition={instant}
                  visible={hoverGlyph === l.key || hoverTask === l.blockerId || hoverTask === l.blockedId}
                  onHover={(on) => setHoverGlyph((h) => (on ? l.key : h === l.key ? null : h))}
                  label={label}
                  onRemove={() => blocked && ref && void links.remove(blocked, ref)}
                />
              );
            })}
        </svg>
      </div>
      {run && (
        <ChainDrag
          key={run.key}
          sourceId={run.sourceId}
          targeting={targeting}
          start={run.start}
          onOver={(id) => useBlockerChain.getState().overId !== id && set({ overId: id })}
          onDrop={linkTo}
          onDone={() => set({ run: null, overId: null })}
        />
      )}
      {breaks.map((b) => (
        <ChainBreak key={b.key} path={b.path} at={b.at} tone={b.open ? "waiting" : "metal"} onDone={() => setBreaks((all) => all.filter((x) => x !== b))} />
      ))}
    </>
  );
}

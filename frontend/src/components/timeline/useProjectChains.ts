import type { DependencyDTO, ProjectListItemDTO } from "@powerscape/shared";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { errorMessage } from "../../api/client";
import { pointAlong, samplePolyline, type Point } from "../../lib/phaseChain";
import { projectChainTargets } from "../../lib/projectChain";
import { BAR_H, type layoutRows } from "../../lib/timelineRows";
import type { Scale } from "../../lib/timelineScale";
import { useLinkProjects, useUndo, useUnlinkProjects } from "../../queries/useProjects";
import type { useUiStore } from "../../stores/uiStore";
import { centreOf, idUnder, type ChainTargeting } from "../projects/chain";
import { routeFor } from "./DependencyChain";
import type { DisplayDates } from "./useSchedulePreview";

type Toast = ReturnType<typeof useUiStore.getState>["toast"];

/**
 * The links between projects on the roadmap: dragging a chain from a bar's handle to link two
 * projects, removing a link, which link's glyph shows under the pointer, each link's route, and the
 * break animation when a link goes away.
 */
export function useProjectChains({
  allProjects,
  dependencies,
  byId,
  layout,
  scale,
  display,
  reduced,
  hideChains,
  bodyRef,
  scrollRef,
  toast,
}: {
  allProjects: ProjectListItemDTO[];
  dependencies: DependencyDTO[];
  byId: Map<number, ProjectListItemDTO>;
  layout: ReturnType<typeof layoutRows>;
  scale: Scale;
  display: (p: ProjectListItemDTO) => DisplayDates;
  reduced: boolean;
  hideChains: boolean;
  bodyRef: RefObject<SVGSVGElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  toast: Toast;
}) {
  const linkProjects = useLinkProjects();
  const unlinkProjects = useUnlinkProjects();
  const undo = useUndo();
  // A chain dragged from a bar's handle: `chain` while it's held, `chainRun` until its
  // retract or connect animation ends.
  const [chain, setChain] = useState<{ sourceId: number; overId: number | null } | null>(null);
  const [chainRun, setChainRun] = useState<{ key: number; sourceId: number; start: Point } | null>(null);
  // The chain under the pointer shows its glyph, which lingers briefly so the pointer can cross a
  // bar (the chain runs under it) to reach the glyph.
  const [hoverLink, setHoverLink] = useState<number | null>(null);
  const hoverLeave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverChain = useCallback((id: number, on: boolean) => {
    if (hoverLeave.current) clearTimeout(hoverLeave.current);
    hoverLeave.current = null;
    if (on) setHoverLink(id);
    else hoverLeave.current = setTimeout(() => setHoverLink((h) => (h === id ? null : h)), 700);
  }, []);
  useEffect(() => () => {
    if (hoverLeave.current) clearTimeout(hoverLeave.current);
  }, []);

  const chainSourceId = chain?.sourceId ?? null;
  const chainTargets = useMemo(
    () => (chainSourceId === null ? null : projectChainTargets(chainSourceId, allProjects, dependencies)),
    [chainSourceId, allProjects, dependencies],
  );
  const chainTargeting: ChainTargeting = {
    anchor: () => (chainRun ? centreOf(`[data-project-chain-handle="${chainRun.sourceId}"]`) : null),
    targetAt: (p) => idUnder(p, "data-project-target"),
    // Snaps to the start of the bar's title strip (finish → start), or its end if it lies behind.
    snapPoint: (id, from) => {
      const bar = document.querySelector(`[data-project-bar="${id}"]`);
      if (!bar) return null;
      const r = bar.getBoundingClientRect();
      return { x: r.left + r.width / 2 >= from.x ? r.left : r.right, y: r.top + BAR_H / 2 };
    },
    canLink: (id) => chainTargets?.get(id) === null,
    scroller: () => scrollRef.current,
  };
  const nameOf = (id: number) => byId.get(id)?.name ?? "another project";

  function linkTo(targetId: number): Promise<"applied" | "cancelled"> {
    const sourceId = chainRun?.sourceId;
    setChain(null);
    if (sourceId === undefined) return Promise.resolve("cancelled");
    return linkProjects.mutateAsync({ successorId: targetId, predecessorId: sourceId }).then(
      (result) => {
        const shifted = result.changes.length;
        toast({
          message: `${nameOf(targetId)} now waits for ${nameOf(sourceId)}${shifted ? `, and ${shifted} project${shifted === 1 ? "" : "s"} moved` : ""}`,
          action: { label: "Undo", onClick: () => undo.mutate(result.batchId) },
        });
        return "applied" as const;
      },
      (err: unknown) => {
        toast({ message: errorMessage(err), tone: "error" });
        return "cancelled" as const;
      },
    );
  }

  function unlink(d: DependencyDTO) {
    unlinkProjects.mutate(
      { projectId: d.targetProjectId, dependencyId: d.id },
      {
        onSuccess: ({ batchId }) =>
          toast({
            message: `${nameOf(d.targetProjectId)} no longer waits for ${nameOf(d.sourceProjectId)}`,
            action: { label: "Undo", onClick: () => undo.mutate(batchId) },
          }),
        onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
      },
    );
  }

  // Each link's route as drawn, so a link that goes away (Remove link, the Dependencies card, an
  // undo) can break apart where it was; links that go with a project just disappear.
  const routes = new Map<number, { route: Point[]; projects: [number, number] }>();
  for (const d of dependencies) {
    const pred = byId.get(d.sourceProjectId);
    const succ = byId.get(d.targetProjectId);
    if (!pred || !succ || !layout.byId.has(pred.id) || !layout.byId.has(succ.id)) continue;
    const a = scale.bar(display(pred).start, display(pred).end);
    const b = scale.bar(display(succ).start, display(succ).end);
    const route = routeFor(d.type, {
      predX: a.x,
      predEnd: a.x + a.width,
      succX: b.x,
      succEnd: b.x + b.width,
      y1: layout.byId.get(pred.id)!.barCenter,
      y2: layout.byId.get(succ.id)!.barCenter,
    });
    routes.set(d.id, { route, projects: [pred.id, succ.id] });
  }
  const drawnRoutes = useRef(routes);
  const [breaks, setBreaks] = useState<{ key: number; path: Point[]; at: Point }[]>([]);
  useEffect(() => {
    const svg = bodyRef.current;
    // Hidden chains have nothing to break.
    if (reduced || hideChains || !svg) return;
    const ids = new Set(dependencies.map((d) => d.id));
    const r = svg.getBoundingClientRect();
    const toScreen = (p: Point) => ({ x: p.x + r.left, y: p.y + r.top });
    const broken = [...drawnRoutes.current]
      .filter(([id, link]) => !ids.has(id) && link.projects.every((pid) => byId.has(pid)))
      .map(([id, { route }]) => ({ key: performance.now() + id, path: samplePolyline(route, 3).map(toScreen), at: toScreen(pointAlong(route, 0.5)) }));
    if (broken.length > 0) setBreaks((all) => [...all, ...broken]);
    // Runs when the links change; the routes are read from the previous render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dependencies]);
  useEffect(() => {
    drawnRoutes.current = routes;
  });

  /** Starts dragging a chain from a project's handle (not while one is still running). */
  function startChain(projectId: number, pointer: Point) {
    if (chainRun) return;
    setChain({ sourceId: projectId, overId: null });
    setChainRun({ key: Date.now(), sourceId: projectId, start: pointer });
  }

  return {
    chain,
    setChain,
    chainRun,
    setChainRun,
    hoverLink,
    hoverChain,
    chainTargets,
    chainTargeting,
    nameOf,
    linkTo,
    unlink,
    startChain,
    routes,
    breaks,
    setBreaks,
  };
}

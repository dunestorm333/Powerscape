/*
 * Tests for Phase 3.6: Draggable phase dependency chains.
 * Tests the logic that ChainOverlay uses to determine valid drop targets.
 */
import { describe, expect, it } from "vitest";

function phase(id: number, name = `P${id}`, orderIndex = id) {
  return { id, name, orderIndex };
}

/** Edge with the property names used by the cycle checker. */
function edge(sourcePhaseId: number, targetPhaseId: number) {
  return { sourceProjectId: sourcePhaseId, targetProjectId: targetPhaseId };
}

/** Dependency with the property names used for duplicate detection. */
function dependency(sourcePhaseId: number, targetPhaseId: number) {
  return { sourcePhaseId, targetPhaseId };
}

/**
 * Cycle check: would adding sourcePhaseId -> targetPhaseId create a cycle?
 * Checks if targetPhaseId can reach sourcePhaseId through existing edges (BFS).
 */
function wouldCreateCycle(
  edges: { sourceProjectId: number; targetProjectId: number }[],
  newTargetId: number,
  newSourceId: number,
): boolean {
  const adj = new Map<number, number[]>();
  for (const { sourceProjectId, targetProjectId } of edges) {
    if (!adj.has(sourceProjectId)) adj.set(sourceProjectId, []);
    adj.get(sourceProjectId)!.push(targetProjectId);
  }
  const visited = new Set<number>();
  const queue = [newTargetId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === newSourceId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of adj.get(current) ?? []) {
      if (!visited.has(next)) queue.push(next);
    }
  }
  return false;
}

/**
 * Determine if a phase can be the target of a chain-link from a source phase.
 * Mirrors ChainOverlay's drop target logic.
 */
function canBeChainTarget(
  sourcePhaseId: number,
  targetPhaseId: number,
  dependencies: { sourcePhaseId: number; targetPhaseId: number }[],
  edges: { sourceProjectId: number; targetProjectId: number }[],
): { valid: boolean; disabledReason: string | null } {
  if (sourcePhaseId === targetPhaseId) return { valid: false, disabledReason: "cannot link to itself" };

  const existingAsSource = new Set(
    dependencies.filter((d) => d.sourcePhaseId === sourcePhaseId).map((d) => d.targetPhaseId),
  );
  if (existingAsSource.has(targetPhaseId)) return { valid: false, disabledReason: "link already exists" };

  const cycle = wouldCreateCycle(edges, targetPhaseId, sourcePhaseId);
  if (cycle) return { valid: false, disabledReason: "it already depends on this phase" };

  return { valid: true, disabledReason: null };
}

describe("chain overlay drop target logic", () => {
  it("rejects self-link", () => {
    const result = canBeChainTarget(1, 1, [], []);
    expect(result.valid).toBe(false);
    expect(result.disabledReason).toBe("cannot link to itself");
  });

  it("rejects duplicate link", () => {
    const deps = [dependency(1, 2)];
    const edges = [edge(1, 2)];
    const result = canBeChainTarget(1, 2, deps, edges);
    expect(result.valid).toBe(false);
    expect(result.disabledReason).toBe("link already exists");
  });

  it("rejects links that create a cycle", () => {
    // 1 -> 2 -> 3: linking 3 -> 1 would create a cycle.
    const edges = [edge(1, 2), edge(2, 3)];
    const result = canBeChainTarget(3, 1, [], edges);
    expect(result.valid).toBe(false);
    expect(result.disabledReason).toBe("it already depends on this phase");
  });

  it("accepts valid links", () => {
    const edges = [edge(2, 3)];
    const result = canBeChainTarget(1, 3, [], edges);
    expect(result.valid).toBe(true);
    expect(result.disabledReason).toBeNull();
  });

  it("accepts links to phases not yet linked", () => {
    const edges = [edge(1, 2)];
    const result = canBeChainTarget(1, 3, [], edges);
    expect(result.valid).toBe(true);
  });

  it("rejects multi-hop cycle", () => {
    // 1 -> 2 -> 3 -> 4: linking 4 -> 1 would create a cycle.
    const edges = [edge(1, 2), edge(2, 3), edge(3, 4)];
    const result = canBeChainTarget(4, 1, [], edges);
    expect(result.valid).toBe(false);
  });

  it("accepts forward link in a chain (no cycle)", () => {
    // 1 -> 2 -> 3: linking 1 -> 3 is fine (no cycle).
    const edges = [edge(1, 2), edge(2, 3)];
    const result = canBeChainTarget(1, 3, [], edges);
    expect(result.valid).toBe(true);
  });
});

describe("chain target computation", () => {
  it("computes valid targets for a source phase", () => {
    const sourcePhaseId = 1;
    const phases = [
      { id: 1, name: "Research", orderIndex: 1 },
      { id: 2, name: "Design", orderIndex: 2 },
      { id: 3, name: "Build", orderIndex: 3 },
      { id: 4, name: "Launch", orderIndex: 4 },
    ];
    const dependencies = [dependency(1, 2)];
    const edges = [edge(1, 2)];

    const targets = phases
      .filter((p) => p.id !== sourcePhaseId)
      .map((p) => ({ phase: p, ...canBeChainTarget(sourcePhaseId, p.id, dependencies, edges) }));

    // Phase 2: has existing link 1->2, so duplicate.
    expect(targets.find((t) => t.phase.id === 2)!.valid).toBe(false);
    // Phase 3: valid.
    expect(targets.find((t) => t.phase.id === 3)!.valid).toBe(true);
    // Phase 4: valid.
    expect(targets.find((t) => t.phase.id === 4)!.valid).toBe(true);
  });
});

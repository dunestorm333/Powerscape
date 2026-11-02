import type { PhaseDTO } from "@powerscape/shared";
import { Check, CornerDownRight, Link2, Lock, LockOpen, X } from "lucide-react";
import { phaseLinks, predecessorOptions } from "../../lib/phaseDependencies";
import { Menu } from "../shared/Menu";
import { useCanvas } from "./canvasContext";

/** A phase name that jumps to that phase's column. */
function PhaseLink({ phase, className = "" }: { phase: PhaseDTO; className?: string }) {
  const c = useCanvas();
  return (
    <button
      type="button"
      onClick={() => c.focusPhase(phase.id)}
      title={`Go to ${phase.name}`}
      className={`max-w-full truncate underline decoration-current/40 underline-offset-2 hover:decoration-current ${className}`}
    >
      {phase.name}
    </button>
  );
}

/**
 * A phase's dependencies (§2.4, §5.5): the lock with "Waiting on …" while a predecessor is
 * incomplete (each name goes to that phase), "Depends on" chips with remove, the phases it
 * unlocks, and a "Depends on…" picker. Blocked/unblocked state is never colour alone: it has
 * an icon and words.
 */
export function PhaseDependencies({ phase }: { phase: PhaseDTO }) {
  const c = useCanvas();
  const { predecessors, successors } = phaseLinks(phase.id, c.phases, c.dependencies);
  // Every incomplete upstream phase, direct ones first (the server's order), indirect ones marked.
  const waiting = phase.waitingOnIds
    .map((id) => ({ id, phase: c.phases.find((p) => p.id === id), indirect: phase.waitingOnIndirectIds.includes(id) }))
    .filter((w): w is { id: number; phase: PhaseDTO; indirect: boolean } => w.phase !== undefined);
  const allOptions = c.canEdit ? predecessorOptions(phase.id, c.phases, c.dependencies) : [];
  // Offered only when one can be chosen; unavailable ones are listed disabled with the reason.
  const options = allOptions.some((o) => o.disabledReason === null) ? allOptions : [];

  if (predecessors.length === 0 && successors.length === 0 && options.length === 0) return null;

  return (
    <div className="space-y-1.5 text-xs">
      {phase.isBlocked && (
        <div className="flex items-start gap-1.5 rounded-md bg-amber-500/10 px-2 py-1.5 text-amber-300">
          <Lock size={12} className="mt-0.5 shrink-0" aria-hidden />
          <span className="min-w-0">
            <span className="font-semibold">Waiting on</span>{" "}
            {waiting.length === phase.waitingOnIds.length
              ? waiting.map((w, i) => (
                  <span key={w.id}>
                    {i > 0 && ", "}
                    <PhaseLink phase={w.phase} />
                    {w.indirect && <span className="text-amber-300/70"> (indirect)</span>}
                  </span>
                ))
              : phase.waitingOn.join(", ")}
          </span>
        </div>
      )}
      {!phase.isBlocked && predecessors.length > 0 && (
        <div className="flex items-center gap-1.5 rounded-md bg-emerald-500/10 px-2 py-1 text-emerald-300">
          <LockOpen size={12} className="shrink-0" aria-hidden />
          <span title="Every phase it depends on is complete">Unlocked</span>
        </div>
      )}

      {(predecessors.length > 0 || options.length > 0) && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-0.5 text-zinc-500">Depends on</span>
          {predecessors.map((p) => (
            <span
              key={p.dependencyId}
              className={`inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pr-1 pl-2 ring-1 ring-inset ${
                p.complete ? "bg-emerald-500/10 text-emerald-300 ring-emerald-500/25" : "bg-zinc-800 text-zinc-200 ring-zinc-700"
              }`}
            >
              {p.complete ? <Check size={11} aria-hidden /> : <Lock size={10} aria-hidden />}
              <span className="sr-only">{p.complete ? "complete:" : "incomplete:"} </span>
              <PhaseLink phase={p.phase} className="min-w-0" />
              {c.canEdit ? (
                <button
                  type="button"
                  aria-label={`Remove dependency on ${p.phase.name}`}
                  title="Remove this dependency"
                  onClick={() => c.removeDependency(phase, p.dependencyId, p.phase)}
                  className="rounded-full p-0.5 opacity-70 hover:bg-zinc-700/60 hover:opacity-100"
                >
                  <X size={11} />
                </button>
              ) : (
                <span className="w-1" />
              )}
            </span>
          ))}
          {options.length > 0 && (
            <Menu
              label={`Add a phase that ${phase.name} depends on`}
              trigger={
                <span className="inline-flex items-center gap-1">
                  <Link2 size={11} aria-hidden /> {predecessors.length ? "Add" : "Add…"}
                </span>
              }
              className="rounded-full px-2 py-0.5 text-zinc-400 ring-1 ring-zinc-700 ring-inset hover:bg-zinc-800 hover:text-zinc-100"
              items={[
                { heading: "Starts after" },
                ...options.map((o) => ({
                  label: o.disabledReason ? `${o.phase.name} (${o.disabledReason})` : o.phase.name,
                  disabled: o.disabledReason !== null,
                  onSelect: () => c.addDependency(phase, o.phase),
                })),
              ]}
            />
          )}
        </div>
      )}

      {successors.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-zinc-400">
          <CornerDownRight size={11} className="text-zinc-500" aria-hidden />
          <span className="text-zinc-500">Unlocks</span>
          {successors.map((s, i) => (
            <span key={s.dependencyId} className="min-w-0">
              {i > 0 && ", "}
              <PhaseLink phase={s.phase} className="text-zinc-300" />
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

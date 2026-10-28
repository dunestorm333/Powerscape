/**
 * A dismissal countdown that can be paused and resumed, e.g. while a toast has keyboard focus
 * or the pointer over it. Pausing keeps the time left; resuming continues from there. Pauses
 * nest by reason ("hover", "focus"), so leaving one doesn't resume while the other still holds.
 */
export interface DismissTimer {
  pause: (reason: string) => void;
  resume: (reason: string) => void;
  cancel: () => void;
}

export interface TimerClock {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

const realClock: TimerClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createDismissTimer(durationMs: number, onExpire: () => void, clock: TimerClock = realClock): DismissTimer {
  let remaining = durationMs;
  let startedAt = clock.now();
  let handle: unknown = clock.setTimeout(onExpire, remaining);
  const holds = new Set<string>();
  let done = false;

  return {
    pause(reason) {
      if (done) return;
      if (holds.size === 0 && handle !== null) {
        clock.clearTimeout(handle);
        handle = null;
        remaining = Math.max(0, remaining - (clock.now() - startedAt));
      }
      holds.add(reason);
    },
    resume(reason) {
      if (done || !holds.delete(reason) || holds.size > 0) return;
      startedAt = clock.now();
      handle = clock.setTimeout(onExpire, remaining);
    },
    cancel() {
      done = true;
      if (handle !== null) clock.clearTimeout(handle);
      handle = null;
    },
  };
}

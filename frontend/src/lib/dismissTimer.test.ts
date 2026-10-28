import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDismissTimer } from "./dismissTimer";

describe("dismiss timer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("expires after its duration", () => {
    const expire = vi.fn();
    createDismissTimer(8000, expire);
    vi.advanceTimersByTime(7999);
    expect(expire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(expire).toHaveBeenCalledOnce();
  });

  it("pauses while held and resumes with the time that was left", () => {
    const expire = vi.fn();
    const t = createDismissTimer(8000, expire);
    vi.advanceTimersByTime(5000);
    t.pause("focus");
    vi.advanceTimersByTime(60_000);
    expect(expire).not.toHaveBeenCalled();
    t.resume("focus");
    vi.advanceTimersByTime(2999);
    expect(expire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(expire).toHaveBeenCalledOnce();
  });

  it("stays paused until every hold is released", () => {
    const expire = vi.fn();
    const t = createDismissTimer(1000, expire);
    t.pause("hover");
    t.pause("focus");
    t.resume("hover");
    vi.advanceTimersByTime(5000);
    expect(expire).not.toHaveBeenCalled();
    t.resume("focus");
    vi.advanceTimersByTime(1000);
    expect(expire).toHaveBeenCalledOnce();
  });

  it("ignores a resume without a matching pause, and never fires once cancelled", () => {
    const expire = vi.fn();
    const t = createDismissTimer(1000, expire);
    t.resume("focus");
    vi.advanceTimersByTime(500);
    t.cancel();
    t.pause("hover");
    t.resume("hover");
    vi.advanceTimersByTime(5000);
    expect(expire).not.toHaveBeenCalled();
  });
});

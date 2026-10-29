import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "./uiStore";

describe("toast holds", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useUiStore.setState({ toasts: [] });
  });
  afterEach(() => vi.useRealTimers());

  it("a toast held by focus and hover times out once the holds are released (region moved)", () => {
    const { toast, pauseToast, releaseToastHolds } = useUiStore.getState();
    toast({ message: "Saved" });
    const id = useUiStore.getState().toasts[0]!.id;
    pauseToast(id, "focus");
    pauseToast(id, "hover");
    vi.advanceTimersByTime(60_000);
    expect(useUiStore.getState().toasts).toHaveLength(1);

    releaseToastHolds();
    vi.advanceTimersByTime(4000);
    expect(useUiStore.getState().toasts).toHaveLength(0);
  });

  it("releasing holds doesn't change an unheld toast's time", () => {
    const { toast, releaseToastHolds } = useUiStore.getState();
    toast({ message: "Saved", action: { label: "Undo", onClick: () => {} } });
    vi.advanceTimersByTime(3000);
    releaseToastHolds();
    vi.advanceTimersByTime(4999);
    expect(useUiStore.getState().toasts).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(useUiStore.getState().toasts).toHaveLength(0);
  });
});

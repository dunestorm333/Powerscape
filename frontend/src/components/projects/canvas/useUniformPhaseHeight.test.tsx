// @vitest-environment jsdom
import { render, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeAll, describe, expect, it } from "vitest";
import { PHASE_HEIGHT_VAR, useUniformPhaseHeight } from "./useUniformPhaseHeight";

/** jsdom has no layout: give each element the heights a browser would. */
function sized(el: HTMLElement | null, height: number) {
  if (el) Object.defineProperty(el, "offsetHeight", { configurable: true, value: height });
}

function Canvas({ phases }: { phases: { header: number; body: number; content: number }[] }) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  useUniformPhaseHeight(scroller);
  return (
    <div ref={setScroller} data-testid="scroller">
      {phases.map((p, i) => (
        <section key={i} data-phase-col={i} ref={(el) => sized(el, p.header + p.body)}>
          <header />
          {/* p-2 in the app; jsdom computes no padding, so the content alone counts here. */}
          <div data-phase-body ref={(el) => sized(el, p.body)}>
            <div data-phase-content ref={(el) => sized(el, p.content)} />
          </div>
        </section>
      ))}
    </div>
  );
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

describe("useUniformPhaseHeight", () => {
  it("shares the tallest phase's natural height, not the height a shorter phase is stretched to", async () => {
    const { getByTestId } = render(
      <Canvas
        phases={[
          // Stretched to 375 already, but its content only needs 200 under a 50px header.
          { header: 50, body: 325, content: 200 },
          // The tallest: 50 + 325.
          { header: 50, body: 325, content: 325 },
        ]}
      />,
    );
    await waitFor(() => expect(getByTestId("scroller").style.getPropertyValue(PHASE_HEIGHT_VAR)).toBe("375px"));
  });
});

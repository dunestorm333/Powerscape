import { describe, expect, it } from "vitest";
import { completionPop, hoverLift, springMotion } from "./microInteractions";

describe("springMotion", () => {
  it("collapses to an instant transition when motion is reduced", () => {
    expect(springMotion(true, { stiffness: 999 })).toEqual({ duration: 0 });
  });

  it("returns a spring when motion is allowed", () => {
    const t = springMotion(false);
    expect(t.type).toBe("spring");
    expect(springMotion(false, { stiffness: 500 }).stiffness).toBe(500);
  });
});

describe("hoverLift", () => {
  it("is empty when motion is reduced", () => {
    expect(hoverLift(true)).toEqual({});
  });

  it("provides hover and tap targets when motion is allowed", () => {
    const lift = hoverLift(false);
    expect(lift.whileHover).toBeDefined();
    expect(lift.whileTap).toBeDefined();
  });
});

describe("completionPop", () => {
  it("exposes rest and pop variants, the pop scaling through a keyframe", () => {
    expect(completionPop.rest).toBeDefined();
    expect(completionPop.pop).toBeDefined();
    const scale = completionPop.pop.scale;
    expect(Array.isArray(scale)).toBe(true);
    expect(scale).toHaveLength(3);
  });
});

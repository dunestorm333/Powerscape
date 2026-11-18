import { describe, expect, it } from "vitest";
import { contrastText } from "./color";
import { isNeutralProject, NEUTRAL_PROJECT_COLOR, projectColor } from "./projectColor";

describe("projectColor", () => {
  it("uses the primary tag's colour", () => {
    expect(projectColor({ color: "#ec4899" })).toBe("#ec4899");
    expect(isNeutralProject({ color: "#ec4899" })).toBe(false);
  });

  it("is neutral grey while the project has no primary tag", () => {
    expect(projectColor({ color: null })).toBe(NEUTRAL_PROJECT_COLOR);
    expect(isNeutralProject({ color: null })).toBe(true);
  });

  it("gives the neutral header readable text", () => {
    expect(contrastText(NEUTRAL_PROJECT_COLOR)).toBe("#ffffff");
  });
});

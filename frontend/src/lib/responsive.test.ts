import { describe, expect, it } from "vitest";
import { editableOn, isMobileViewport, MOBILE_BREAKPOINT } from "./responsive";

describe("mobile viewport", () => {
  it("treats widths below the breakpoint as a phone", () => {
    expect(isMobileViewport(MOBILE_BREAKPOINT - 1)).toBe(true);
    expect(isMobileViewport(320)).toBe(true);
  });

  it("treats the breakpoint and up as tablet/desktop", () => {
    expect(isMobileViewport(MOBILE_BREAKPOINT)).toBe(false);
    expect(isMobileViewport(768)).toBe(false);
    expect(isMobileViewport(1024)).toBe(false);
  });

  it("keeps editing full on desktop/tablet and read-only on mobile", () => {
    expect(editableOn(true, 500)).toBe(false);
    expect(editableOn(true, 800)).toBe(true);
    expect(editableOn(true, 1200)).toBe(true);
    // A viewer is never editable, regardless of device.
    expect(editableOn(false, 1200)).toBe(false);
  });
});

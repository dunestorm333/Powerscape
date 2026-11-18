import { describe, expect, it } from "vitest";
import { APP_VERSION } from "./index.js";

describe("APP_VERSION", () => {
  it("is the current release, exported from the package root", () => {
    expect(APP_VERSION).toBe("0.10.3.0");
  });
});

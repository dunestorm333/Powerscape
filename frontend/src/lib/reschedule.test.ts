import { describe, expect, it } from "vitest";
import { canReschedule } from "./reschedule";

describe("canReschedule", () => {
  it("is for a project's admins, which includes its owner and workspace admins", () => {
    expect(canReschedule({ myRole: "admin", status: "active" })).toBe(true);
    expect(canReschedule({ myRole: "editor", status: "active" })).toBe(false);
    expect(canReschedule({ myRole: "viewer", status: "active" })).toBe(false);
  });

  it("is never for an archived project", () => {
    expect(canReschedule({ myRole: "admin", status: "archived" })).toBe(false);
  });
});

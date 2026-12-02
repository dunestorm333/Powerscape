import { describe, expect, it } from "vitest";
import { canAddPhase, canReschedule, moveRefusedMessage, refusesMove } from "./reschedule";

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

describe("canAddPhase", () => {
  it("is for a roadmap project's admins, and Personal Board's owner", () => {
    expect(canAddPhase({ myRole: "admin", status: "active" }, false)).toBe(true);
    expect(canAddPhase({ myRole: "editor", status: "active" }, false)).toBe(false);
    expect(canAddPhase({ myRole: "editor", status: "active" }, true)).toBe(true);
    expect(canAddPhase({ myRole: "admin", status: "archived" }, false)).toBe(false);
  });
});

describe("a move the user can't make", () => {
  it("is refused on a live project they can't reschedule, but not on an archived one", () => {
    expect(refusesMove({ myRole: "editor", status: "active" })).toBe(true);
    expect(refusesMove({ myRole: "viewer", status: "active" })).toBe(true);
    expect(refusesMove({ myRole: "admin", status: "active" })).toBe(false);
    expect(refusesMove({ myRole: "editor", status: "archived" })).toBe(false);
  });

  it("says who can move it", () => {
    expect(moveRefusedMessage("Bea")).toBe("You don't have access to move this project. Only the project owner (Bea) or an admin can reschedule it.");
    expect(moveRefusedMessage(null)).toBe("You don't have access to move this project. Only the project owner or an admin can reschedule it.");
  });
});

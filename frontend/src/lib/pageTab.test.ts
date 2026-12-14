import { describe, expect, it } from "vitest";
import { pageTab } from "./pageTab";

describe("pageTab", () => {
  it("maps the sidebar tabs", () => {
    expect(pageTab("/dashboard")).toBe("home");
    expect(pageTab("/")).toBe("roadmap");
    expect(pageTab("/board")).toBe("board");
    expect(pageTab("/backlog")).toBe("backlog");
    expect(pageTab("/team-board")).toBe("team-board");
    expect(pageTab("/team")).toBe("team");
    expect(pageTab("/settings")).toBe("settings");
    expect(pageTab("/profile")).toBe("profile");
  });

  it("counts project focus URLs as the roadmap", () => {
    expect(pageTab("/projects/3")).toBe("roadmap");
    expect(pageTab("/projects/3/tasks/9")).toBe("roadmap");
  });

  it("falls back to the roadmap for unknown paths", () => {
    expect(pageTab("/unknown")).toBe("roadmap");
    expect(pageTab("")).toBe("roadmap");
  });
});

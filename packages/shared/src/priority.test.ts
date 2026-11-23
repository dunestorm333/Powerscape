import { describe, expect, it } from "vitest";
import { activityText } from "./activityText.js";
import { byPriority } from "./phases.js";
import { taskCreateSchema, taskUpdateSchema } from "./schemas.js";

describe("task priority", () => {
  it("sorts High, Medium, Low, then none, keeping the order of ties", () => {
    const tasks = [
      { id: 1, priority: null },
      { id: 2, priority: "low" },
      { id: 3, priority: "high" },
      { id: 4, priority: null },
      { id: 5, priority: "medium" },
      { id: 6, priority: "high" },
    ] as const;
    expect([...tasks].sort(byPriority).map((t) => t.id)).toEqual([3, 6, 5, 2, 1, 4]);
  });

  it("is accepted on tasks, null clearing it", () => {
    expect(taskCreateSchema.parse({ phaseId: 1, title: "T", priority: "high" }).priority).toBe("high");
    expect(taskCreateSchema.parse({ phaseId: 1, title: "T" }).priority).toBeUndefined();
    expect(taskUpdateSchema.parse({ priority: null }).priority).toBeNull();
    expect(() => taskUpdateSchema.parse({ priority: "urgent" })).toThrow();
  });

  it("reads as a sentence in the activity log", () => {
    const text = (from: "high" | null, to: "high" | "low" | null) =>
      activityText(
        {
          id: "b1:task:10",
          batchId: "b1",
          createdAt: "2026-11-12T10:00:00.000Z",
          actor: { id: 1, name: "Sam", avatarUrl: null, accentColor: null },
          subject: { type: "task", id: 10, name: "Build" },
          changes: [{ type: "priority", from, to }],
          cause: null,
          undone: null,
          viaKey: null,
        },
        { perspective: "task" },
      );
    expect(text(null, "high")).toBe("Sam set its priority to High");
    expect(text("high", "low")).toContain("to Low");
    expect(text("high", null)).toBe("Sam cleared its priority");
  });
});

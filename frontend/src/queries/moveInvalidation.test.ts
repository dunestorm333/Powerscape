import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { invalidateBacklog } from "./useBacklog";
import { invalidateMoves } from "./usePersonalBoard";
import { tagKeys } from "./useTags";

/** Moving a task maps its tags into the destination's list, creating any that are missing there. */
describe("refreshing after a move", () => {
  for (const [name, invalidate] of [
    ["to or from the Personal Board", invalidateMoves],
    ["into the backlog", invalidateBacklog],
  ] as const) {
    it(`refetches the workspace and personal tag lists after a move ${name}`, async () => {
      const qc = new QueryClient();
      qc.setQueryData(tagKeys.all, []);
      qc.setQueryData(tagKeys.personal, []);
      await invalidate(qc);
      expect(qc.getQueryState(tagKeys.all)?.isInvalidated).toBe(true);
      expect(qc.getQueryState(tagKeys.personal)?.isInvalidated).toBe(true);
    });
  }
});

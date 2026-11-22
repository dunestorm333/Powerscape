import { describe, expect, it } from "vitest";
import { composerSegments } from "./composerHighlight";

describe("composerSegments", () => {
  it("marks the chosen mentions and references and keeps the text whole", () => {
    const text = "Hi @Sam, see !Ship it and @Samantha!";
    const segs = composerSegments(text, [{ id: 3, name: "Sam" }], [{ id: 20, title: "Ship it" }]);
    expect(segs).toEqual([
      { kind: "text", text: "Hi " },
      { kind: "mention", text: "@Sam", id: 3 },
      { kind: "text", text: ", see " },
      { kind: "reference", text: "!Ship it", id: 20 },
      { kind: "text", text: " and @Samantha!" },
    ]);
    expect(segs.map((s) => s.text).join("")).toBe(text);
  });

  it("marks an unavailable reference's raw token, in either form", () => {
    expect(composerSegments("Gone ![task:99] and !![task:98]\n", [], [])).toEqual([
      { kind: "text", text: "Gone " },
      { kind: "unavailable", text: "![task:99]", id: 99 },
      { kind: "text", text: " and " },
      { kind: "unavailable", text: "!![task:98]", id: 98 },
      { kind: "text", text: "\n" },
    ]);
  });

  it("highlights nothing for text that only looks like a reference or mention", () => {
    expect(composerSegments("great! @nobody !Unknown", [], [{ id: 1, title: "Ship" }])).toEqual([{ kind: "text", text: "great! @nobody !Unknown" }]);
    expect(composerSegments("", [], [])).toEqual([]);
  });

  it("lets the run that starts first win where two overlap", () => {
    const segs = composerSegments("!Ask @Sam now", [{ id: 3, name: "Sam" }], [{ id: 7, title: "Ask @Sam" }]);
    expect(segs).toEqual([
      { kind: "reference", text: "!Ask @Sam", id: 7 },
      { kind: "text", text: " now" },
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { checklistItems } from "./checklist";

describe("checklistItems", () => {
  it("reads each checkbox line, ticked or not", () => {
    expect(checklistItems("- [ ] milk\n* [x] eggs\r\n- [X] bread")).toEqual([
      { title: "milk", done: false },
      { title: "eggs", done: true },
      { title: "bread", done: true },
    ]);
  });

  it("ignores other lines and checkbox lines inside a code block", () => {
    expect(checklistItems("Shopping\n- plain\n```\n- [ ] example\n```\n- [ ] real")).toEqual([{ title: "real", done: false }]);
  });

  it("makes each line of a pasted list an item, without its marker", () => {
    expect(checklistItems("- milk\n* eggs\n\n+ bread\n1. jam\n2) tea")).toEqual(
      ["milk", "eggs", "bread", "jam", "tea"].map((title) => ({ title, done: false }))
    );
  });

  it("makes each plain line an item when there are several", () => {
    expect(checklistItems("Write the spec\r\nReview it\n")).toEqual([
      { title: "Write the spec", done: false },
      { title: "Review it", done: false },
    ]);
  });

  it("skips code blocks in a pasted list", () => {
    expect(checklistItems("- one\n```\ncode\n```\n- two")).toEqual([
      { title: "one", done: false },
      { title: "two", done: false },
    ]);
  });

  it("returns nothing for a single line, which pastes as usual", () => {
    expect(checklistItems("just a sentence")).toEqual([]);
    expect(checklistItems("- one item\n\n")).toEqual([]);
  });
});

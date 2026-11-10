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

  it("returns nothing for ordinary text", () => {
    expect(checklistItems("just a sentence")).toEqual([]);
  });
});

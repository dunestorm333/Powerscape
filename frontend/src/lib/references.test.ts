import type { ReferenceCandidateDTO } from "@powerscape/shared";
import { describe, expect, it } from "vitest";
import { filterReferences, insertReference, referenceQuery, toEditableTextRefs, toStoredRefs } from "./references";

/* Phase 6.18: the composer shows "!!Title" and stores `!![task:<id>]`. A single "!" never triggers. */

const task = (id: number, title: string, parentTitle: string | null = null): ReferenceCandidateDTO => ({
  id,
  title,
  parentId: parentTitle === null ? null : 1,
  parentTitle,
});

describe("referenceQuery", () => {
  it("finds the !! being typed at the caret", () => {
    expect(referenceQuery("open !!fix", 11)).toEqual({ start: 5, query: "fix" });
    expect(referenceQuery("!!", 2)).toEqual({ start: 0, query: "" });
    expect(referenceQuery("(!!Task", 7)).toEqual({ start: 1, query: "Task" });
    expect(referenceQuery("'!!Task", 7)).toEqual({ start: 1, query: "Task" });
    expect(referenceQuery("!!Ship the re", 13)).toEqual({ start: 0, query: "Ship the re" });
    // Text past the caret doesn't matter, and a second "!!" after the caret isn't looked at.
    expect(referenceQuery("!!Ta!!sk", 4)).toEqual({ start: 0, query: "Ta" });
  });

  it("never fires on a single ! or on a ! glued to other text", () => {
    expect(referenceQuery("hi !one", 7)).toBeNull();
    expect(referenceQuery("!Fix", 4)).toBeNull();
    expect(referenceQuery("a!!b", 4)).toBeNull();
    expect(referenceQuery("!!!Task", 7)).toBeNull(); // a "!!" right after a "!" isn't a fresh trigger
    expect(referenceQuery("see https://x!!y", 16)).toBeNull(); // a "!!" glued to a URL reads as text
  });

  it("ends the query on an edge space, a ! or @ inside, a newline, or too much text", () => {
    expect(referenceQuery("!! ship", 7)).toBeNull();
    expect(referenceQuery("!!Ship ", 7)).toBeNull();
    expect(referenceQuery("!!Fix!me", 8)).toBeNull();
    expect(referenceQuery("!!mail@x", 8)).toBeNull();
    expect(referenceQuery("!!a\nb", 5)).toBeNull();
    expect(referenceQuery(`!!${"x".repeat(41)}`, 43)).toBeNull();
    expect(referenceQuery(`!!${"x".repeat(40)}`, 42)).toEqual({ start: 0, query: "x".repeat(40) });
  });

  it("reads the reference side of a text that also holds a mention", () => {
    // "@" ends the reference query for the mention side, and a picked title still lets "@…" start.
    expect(referenceQuery("@Sam !!Ot", 9)).toEqual({ start: 5, query: "Ot" });
    expect(referenceQuery("!!Ship it @", 11)).toBeNull();
  });
});

describe("insertReference", () => {
  it("replaces the typed query with !!Title and a space, placing the caret after it", () => {
    expect(insertReference("hi !!ta there", 3, 7, "Task A")).toEqual({ text: "hi !!Task A there", caret: 12 });
    expect(insertReference("!!s", 0, 3, "Sam")).toEqual({ text: "!!Sam ", caret: 6 });
  });
});

describe("toStoredRefs", () => {
  it("turns the chosen titles' !!Title into tokens and leaves other text alone", () => {
    expect(toStoredRefs("See !!Ship it and !!Fix login here", [{ id: 20, title: "Ship it" }, { id: 21, title: "Fix login" }])).toBe(
      "See !![task:20] and !![task:21] here",
    );
    // A title only counts after "!!", and only when exactly chosen.
    expect(toStoredRefs("just !!Something else and !!Ship it", [{ id: 20, title: "Ship it" }])).toBe("just !!Something else and !![task:20]");
  });

  it("matches the longest title first, so a title that extends another can't be cut short", () => {
    const refs = [
      { id: 1, title: "Task" },
      { id: 2, title: "Task list" },
    ];
    expect(toStoredRefs("!!Task list, not just a !!Task", refs)).toBe("!![task:2], not just a !![task:1]");
  });

  it("handles titles with bracket and punctuation characters as literal text", () => {
    expect(toStoredRefs("Blocked by !!Fix (QA) and !!Save $0.5 [x]", [{ id: 4, title: "Fix (QA)" }, { id: 5, title: "Save $0.5 [x]" }])).toBe(
      "Blocked by !![task:4] and !![task:5]",
    );
  });

  it("keeps raw tokens it wasn't asked to store, and the first id when two chosen tasks share a title", () => {
    expect(toStoredRefs("Gone !![task:99] still", [])).toBe("Gone !![task:99] still");
    expect(toStoredRefs("Gone !![task:99] still", [{ id: 1, title: "Dup" }])).toBe("Gone !![task:99] still");
    expect(toStoredRefs("!!Dup and !!Dup", [{ id: 1, title: "Dup" }, { id: 2, title: "Dup" }])).toBe("!![task:1] and !![task:1]");
  });
});

describe("toEditableTextRefs", () => {
  it("shows tokens as !!Title, seeds the refs that store them back, and round-trips", () => {
    const body = "See !![task:20] and !![task:21] now";
    const { text, refs } = toEditableTextRefs(body, (id) => (id === 20 ? "Ship it" : id === 21 ? "Fix login" : null));
    expect(text).toBe("See !!Ship it and !!Fix login now");
    expect(refs).toEqual([
      { id: 20, title: "Ship it" },
      { id: 21, title: "Fix login" },
    ]);
    expect(toStoredRefs(text, refs)).toBe(body);
    // The same task referenced twice is chosen once.
    expect(toEditableTextRefs("!![task:20] x !![task:20]", () => "Ship it").refs).toEqual([{ id: 20, title: "Ship it" }]);
  });

  it("leaves an unavailable reference's raw token in the text, so the edit round-trip keeps it", () => {
    const body = "Gone !![task:99], live !![task:20]";
    const { text, refs } = toEditableTextRefs(body, (id) => (id === 20 ? "Ship it" : null));
    expect(text).toBe("Gone !![task:99], live !!Ship it");
    expect(refs).toEqual([{ id: 20, title: "Ship it" }]);
    expect(toStoredRefs(text, refs)).toBe(body);
  });
});

describe("filterReferences", () => {
  const tasks = [task(1, "Ship release"), task(2, "Release notes"), task(3, "Fix login", "Launch week"), task(4, "Audit trail")];

  it("ranks title prefixes, then word prefixes, then titles or parent titles containing", () => {
    expect(filterReferences(tasks, "release").map((t) => t.id)).toEqual([2, 1]);
    expect(filterReferences(tasks, "RELEASE").map((t) => t.id)).toEqual([2, 1]);
    expect(filterReferences(tasks, "ship").map((t) => t.id)).toEqual([1]);
    expect(filterReferences(tasks, "log").map((t) => t.id)).toEqual([3]);
    // The sub-task's parent title counts too, like a mention's email: "back" finds it under "Backlog…".
    expect(filterReferences(tasks, "aunch").map((t) => t.id)).toEqual([3]);
    expect(filterReferences(tasks, "zz")).toEqual([]);
  });

  it("lists everything by title for an empty query, and caps the list", () => {
    expect(filterReferences(tasks, "").map((t) => t.title)).toEqual(["Audit trail", "Fix login", "Release notes", "Ship release"]);
    expect(filterReferences(tasks, "", 2)).toHaveLength(2);
  });
});

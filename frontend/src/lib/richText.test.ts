import { describe, expect, it } from "vitest";
import {
  indentLines,
  insertRule,
  parseBlocks,
  parseRich,
  toggleCodeBlock,
  toggleHeading,
  toggleLink,
  toggleList,
  toggleMark,
  toggleQuote,
  type Block,
  type ListBlock,
} from "./richText";

describe("parseBlocks", () => {
  it("parses headers by their number of #", () => {
    expect(parseBlocks("# One\n### Three")).toEqual([
      { kind: "heading", level: 1, children: [{ kind: "text", text: "One" }] },
      { kind: "heading", level: 3, children: [{ kind: "text", text: "Three" }] },
    ]);
  });

  it("groups consecutive bullets into one list", () => {
    expect(parseBlocks("- a\n* **b**\n\n- c")).toEqual([
      {
        kind: "list",
        style: "bullet",
        items: [
          { children: [{ kind: "text", text: "a" }], nested: [] },
          { children: [{ kind: "bold", children: [{ kind: "text", text: "b" }] }], nested: [] },
        ],
      },
      { kind: "list", style: "bullet", items: [{ children: [{ kind: "text", text: "c" }], nested: [] }] },
    ]);
  });

  it("keeps lines of a paragraph together and keeps italics apart from bullets", () => {
    expect(parseBlocks("first line\n*second* line")).toEqual([
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "first line\n" },
          { kind: "italic", children: [{ kind: "text", text: "second" }] },
          { kind: "text", text: " line" },
        ],
      },
    ]);
  });

  it("groups checkbox lines into one task list", () => {
    expect(parseBlocks("Intro\n- [ ] milk\n- [x] **eggs**\n- plain")).toEqual([
      { kind: "paragraph", children: [{ kind: "text", text: "Intro" }] },
      {
        kind: "list",
        style: "tasks",
        items: [
          { checked: false, children: [{ kind: "text", text: "milk" }], nested: [] },
          { checked: true, children: [{ kind: "bold", children: [{ kind: "text", text: "eggs" }] }], nested: [] },
        ],
      },
      { kind: "list", style: "bullet", items: [{ children: [{ kind: "text", text: "plain" }], nested: [] }] },
    ]);
  });

  it("does not treat #text without a space as a header", () => {
    expect(parseBlocks("#tag")).toEqual([{ kind: "paragraph", children: [{ kind: "text", text: "#tag" }] }]);
  });
});

describe("parseRich", () => {
  it("parses bold, italic and underline", () => {
    expect(parseRich("a **b** *c* ++d++")).toEqual([
      { kind: "text", text: "a " },
      { kind: "bold", children: [{ kind: "text", text: "b" }] },
      { kind: "text", text: " " },
      { kind: "italic", children: [{ kind: "text", text: "c" }] },
      { kind: "text", text: " " },
      { kind: "underline", children: [{ kind: "text", text: "d" }] },
    ]);
  });

  it("nests marks and links", () => {
    expect(parseRich("**see https://a.com**")).toEqual([
      {
        kind: "bold",
        children: [
          { kind: "text", text: "see " },
          { kind: "link", text: "https://a.com", href: "https://a.com" },
        ],
      },
    ]);
  });

  it("leaves a lone asterisk as text", () => {
    expect(parseRich("2 * 3")).toEqual([{ kind: "text", text: "2 * 3" }]);
  });
});

describe("code", () => {
  it("keeps a fenced block's lines as they are, with no formatting or checkboxes", () => {
    expect(parseBlocks("Before\n```\n- [ ] **not** a task\n# not a header\n```\nAfter")).toEqual([
      { kind: "paragraph", children: [{ kind: "text", text: "Before" }] },
      { kind: "code", text: "- [ ] **not** a task\n# not a header" },
      { kind: "paragraph", children: [{ kind: "text", text: "After" }] },
    ]);
  });

  it("runs an unclosed block to the end of the description", () => {
    expect(parseBlocks("```\nline")).toEqual([{ kind: "code", text: "line" }]);
  });

  it("parses inline code, and its content is literal", () => {
    expect(parseRich("use `**x**` or **y**")).toEqual([
      { kind: "text", text: "use " },
      { kind: "code", text: "**x**" },
      { kind: "text", text: " or " },
      { kind: "bold", children: [{ kind: "text", text: "y" }] },
    ]);
  });
});

describe("images", () => {
  it("parses a web image in place within the text", () => {
    expect(parseRich("see ![chart](https://x.com/a.png) here")).toEqual([
      { kind: "text", text: "see " },
      { kind: "image", alt: "chart", src: "https://x.com/a.png" },
      { kind: "text", text: " here" },
    ]);
  });

  it("keeps images that are not web addresses as text", () => {
    expect(parseRich("![x](javascript:alert)")).toEqual([{ kind: "text", text: "![x](javascript:alert)" }]);
  });

  it("renders the app's own uploaded images, and keeps other relative paths as text", () => {
    expect(parseRich("![shot](/api/images/ab12.png) and ![x](docs/pic.png)")).toEqual([
      { kind: "image", alt: "shot", src: "/api/images/ab12.png" },
      { kind: "text", text: " and " },
      { kind: "text", text: "![x](docs/pic.png)" },
    ]);
  });
});

describe("toggleMark", () => {
  it("wraps the selection and keeps it selected", () => {
    expect(toggleMark("hello world", 6, 11, "bold")).toEqual({ value: "hello **world**", start: 8, end: 13 });
  });

  it("unwraps a selection already inside the markers", () => {
    expect(toggleMark("hello **world**", 8, 13, "bold")).toEqual({ value: "hello world", start: 6, end: 11 });
  });

  it("unwraps when the markers themselves are selected", () => {
    expect(toggleMark("hello **world**", 6, 15, "bold")).toEqual({ value: "hello world", start: 6, end: 11 });
  });

  it("places the cursor between empty markers", () => {
    expect(toggleMark("ab", 1, 1, "underline")).toEqual({ value: "a++++b", start: 3, end: 3 });
  });
});

/** A list's items as plain text, with each item's nested lists, for compact expectations. */
type Outline = { style: string; start?: number; items: (string | [string, Outline[]])[] };
function outline(list: Block): Outline {
  const l = list as ListBlock;
  const text = (nodes: { kind: string; text?: string }[]) => nodes.map((n) => n.text ?? "").join("");
  return {
    style: l.style,
    ...(l.start !== undefined ? { start: l.start } : {}),
    items: l.items.map((item) => {
      const label = (item.checked === undefined ? "" : item.checked ? "[x] " : "[ ] ") + text(item.children as { kind: string; text?: string }[]);
      return item.nested.length ? [label, item.nested.map(outline)] : label;
    }),
  };
}

describe("nested lists", () => {
  it("nests a line indented further under the item above it, and returns to the outer list", () => {
    expect(parseBlocks("- a\n  - b\n    - c\n  - d\n- e").map(outline)).toEqual([
      { style: "bullet", items: [["a", [{ style: "bullet", items: [["b", [{ style: "bullet", items: ["c"] }]], "d"] }]], "e"] },
    ]);
  });

  it("parses numbered lists, keeping the first number, nested under bullets and the other way round", () => {
    expect(parseBlocks("3. three\n   - note\n4) four\n- x\n  1. one").map(outline)).toEqual([
      { style: "ordered", start: 3, items: [["three", [{ style: "bullet", items: ["note"] }]], "four"] },
      { style: "bullet", items: [["x", [{ style: "ordered", start: 1, items: ["one"] }]]] },
    ]);
  });

  it("nests checkboxes, with their ticks, under any item", () => {
    expect(parseBlocks("- [ ] parent\n  - [x] done\n  - [ ] open\n    - detail").map(outline)).toEqual([
      { style: "tasks", items: [["[ ] parent", [{ style: "tasks", items: ["[x] done", ["[ ] open", [{ style: "bullet", items: ["detail"] }]]] }]]] },
    ]);
  });

  it("accepts any indent width and tabs", () => {
    expect(parseBlocks("- a\n    - b\n\t- c").map(outline)).toEqual([{ style: "bullet", items: [["a", [{ style: "bullet", items: ["b", "c"] }]]] }]);
  });

  it("keeps a list whole when its first item is indented more than the rest", () => {
    expect(parseBlocks("  - a\n- b").map(outline)).toEqual([{ style: "bullet", items: ["a", "b"] }]);
  });

  it("starts a sibling list when the style changes at the same depth", () => {
    expect(parseBlocks("- a\n  - b\n  1. c").map(outline)).toEqual([
      { style: "bullet", items: [["a", [{ style: "bullet", items: ["b"] }, { style: "ordered", start: 1, items: ["c"] }]]] },
    ]);
  });

  it("ends the lists at a paragraph line", () => {
    const blocks = parseBlocks("- a\n  - b\ntext\n  - c");
    expect(blocks.map((b) => b.kind)).toEqual(["list", "paragraph", "list"]);
    expect(outline(blocks[2]!)).toEqual({ style: "bullet", items: ["c"] });
  });
});

describe("indentLines", () => {
  it("indents the caret's line by two spaces and moves the caret with its text", () => {
    expect(indentLines("- a\n- b", 6, 6, false)).toEqual({ value: "- a\n  - b", start: 8, end: 8, from: 4, to: 7, text: "  - b" });
  });

  it("outdents by up to two spaces, or a tab", () => {
    expect(indentLines("    - b", 7, 7, true)?.value).toBe("  - b");
    expect(indentLines(" - b", 4, 4, true)?.value).toBe("- b");
    expect(indentLines("\t- b", 3, 3, true)?.value).toBe("- b");
  });

  it("keeps a caret inside the removed spaces at the line's start", () => {
    expect(indentLines("  - b", 1, 1, true)).toMatchObject({ value: "- b", start: 0, end: 0 });
  });

  it("indents and outdents every line of a selection, keeping the same text selected", () => {
    const value = "- a\n- b\n- c";
    const indented = indentLines(value, 2, 9, false)!;
    expect(indented).toMatchObject({ value: "  - a\n  - b\n  - c", start: 4, end: 15 });
    expect(indented.value.slice(indented.start, indented.end)).toBe(value.slice(2, 9).replace(/\n/g, "\n  "));
    const outdented = indentLines(indented.value, indented.start, indented.end, true)!;
    expect(outdented).toMatchObject({ value, start: 2, end: 9 });
  });

  it("leaves the line after a selection that ends at its start", () => {
    expect(indentLines("a\nb\nc", 0, 2, false)).toMatchObject({ value: "  a\nb\nc", start: 2, end: 4 });
  });

  it("changes nothing when there is nothing to outdent", () => {
    expect(indentLines("- a", 1, 1, true)).toBeNull();
  });
});

describe("more Markdown", () => {
  it("parses strikethrough and Markdown links, keeping unsafe addresses as text", () => {
    expect(parseRich("~~old~~ [docs](https://a.com/x) [w](www.b.com) [bad](javascript:x)")).toEqual([
      { kind: "strike", children: [{ kind: "text", text: "old" }] },
      { kind: "text", text: " " },
      { kind: "link", text: "docs", href: "https://a.com/x" },
      { kind: "text", text: " " },
      { kind: "link", text: "w", href: "https://www.b.com" },
      { kind: "text", text: " " },
      { kind: "text", text: "[bad](javascript:x)" },
    ]);
  });

  it("parses quotes, with blocks of their own, and horizontal rules", () => {
    expect(parseBlocks("> # Title\n> - a\n>\n> text\n---\nafter\n* * *")).toEqual([
      {
        kind: "quote",
        children: [
          { kind: "heading", level: 1, children: [{ kind: "text", text: "Title" }] },
          { kind: "list", style: "bullet", items: [{ children: [{ kind: "text", text: "a" }], nested: [] }] },
          { kind: "paragraph", children: [{ kind: "text", text: "text" }] },
        ],
      },
      { kind: "rule" },
      { kind: "paragraph", children: [{ kind: "text", text: "after" }] },
      { kind: "rule" },
    ]);
  });

  it("toggles strikethrough and inline code marks", () => {
    expect(toggleMark("a b", 2, 3, "strike")).toEqual({ value: "a ~~b~~", start: 4, end: 5 });
    expect(toggleMark("a `b`", 3, 4, "code")).toEqual({ value: "a b", start: 2, end: 3 });
  });
});

describe("toggleHeading", () => {
  it("makes the caret's line a header, keeping the caret on its text", () => {
    expect(toggleHeading("a\ntitle", 4, 4, 2)).toMatchObject({ value: "a\n## title", start: 7, end: 7 });
  });

  it("changes the level of a header, and removes it when it is already that level", () => {
    expect(toggleHeading("# t", 3, 3, 3)).toMatchObject({ value: "### t", start: 5 });
    expect(toggleHeading("### t", 5, 5, 3)).toMatchObject({ value: "t", start: 1 });
  });

  it("starts a header on an empty line", () => {
    expect(toggleHeading("", 0, 0, 1)).toMatchObject({ value: "# ", start: 2, end: 2 });
  });
});

describe("toggleList", () => {
  it("makes each selected line a bullet and skips blank lines", () => {
    expect(toggleList("a\n\nb", 0, 4, "bullet")).toMatchObject({ value: "- a\n\n- b", start: 2, end: 8 });
  });

  it("numbers lines from 1 at each indent, replacing other markers", () => {
    expect(toggleList("- a\n  - [ ] b\n  c\nd", 0, 19, "ordered")?.value).toBe("1. a\n  1. b\n  2. c\n2. d");
  });

  it("makes checkboxes and removes the markers when every line already has them", () => {
    const added = toggleList("a\nb", 0, 3, "tasks")!;
    expect(added.value).toBe("- [ ] a\n- [ ] b");
    expect(toggleList(added.value, 0, added.value.length, "tasks")?.value).toBe("a\nb");
    expect(toggleList("  - x", 5, 5, "bullet")).toMatchObject({ value: "  x", start: 3 });
  });

  it("starts an item on an empty line", () => {
    expect(toggleList("", 0, 0, "tasks")).toMatchObject({ value: "- [ ] ", start: 6 });
  });
});

describe("toggleQuote", () => {
  it("quotes the selected lines, joining blank ones into the quote, and unquotes them again", () => {
    const quoted = toggleQuote("a\n\nb", 0, 4)!;
    expect(quoted).toMatchObject({ value: "> a\n>\n> b", start: 2, end: 9 });
    expect(toggleQuote(quoted.value, 0, quoted.value.length)?.value).toBe("a\n\nb");
  });
});

describe("toggleCodeBlock", () => {
  it("fences the selected lines, keeping them selected", () => {
    expect(toggleCodeBlock("x\na\nb\ny", 2, 5)).toEqual({ value: "x\n```\na\nb\n```\ny", start: 6, end: 9 });
  });

  it("leaves the caret inside an empty block on a blank line", () => {
    expect(toggleCodeBlock("", 0, 0)).toEqual({ value: "```\n\n```", start: 4, end: 4 });
  });

  it("removes the fences of the block the caret is in", () => {
    expect(toggleCodeBlock("x\n```ts\ncode\n```\ny", 10, 10)).toEqual({ value: "x\ncode\ny", start: 4, end: 4 });
    expect(toggleCodeBlock("```\nopen", 5, 5)).toEqual({ value: "open", start: 1, end: 1 });
  });
});

describe("insertRule", () => {
  it("adds a rule on its own line after the caret's line", () => {
    expect(insertRule("text", 2, 2)).toEqual({ value: "text\n---\n", start: 9, end: 9 });
    expect(insertRule("a\nb", 0, 0)).toEqual({ value: "a\n---\nb", start: 6, end: 6 });
  });

  it("puts the rule on a blank line the caret is on", () => {
    expect(insertRule("a\n\nb", 2, 2)).toEqual({ value: "a\n---\nb", start: 6, end: 6 });
  });
});

describe("toggleLink", () => {
  it("links selected text and selects the address to fill in", () => {
    const next = toggleLink("see docs", 4, 8);
    expect(next.value).toBe("see [docs](url)");
    expect(next.value.slice(next.start, next.end)).toBe("url");
  });

  it("links a selected address and selects the text to fill in", () => {
    const next = toggleLink("https://a.com", 0, 13);
    expect(next.value).toBe("[link text](https://a.com)");
    expect(next.value.slice(next.start, next.end)).toBe("link text");
  });

  it("inserts a link at the caret", () => {
    const next = toggleLink("", 0, 0);
    expect(next.value).toBe("[link text](url)");
    expect(next.value.slice(next.start, next.end)).toBe("link text");
  });

  it("removes a link the selection is in, keeping its text selected", () => {
    expect(toggleLink("a [docs](https://x.com) b", 4, 4)).toEqual({ value: "a docs b", start: 2, end: 6 });
    expect(toggleLink("[d](u)", 0, 6)).toEqual({ value: "d", start: 0, end: 1 });
  });
});

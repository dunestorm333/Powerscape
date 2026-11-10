import { describe, expect, it } from "vitest";
import { linksIn, parseBlocks, parseRich, toggleMark } from "./richText";

describe("parseBlocks", () => {
  it("parses headers by their number of #", () => {
    expect(parseBlocks("# One\n### Three")).toEqual([
      { kind: "heading", level: 1, children: [{ kind: "text", text: "One" }] },
      { kind: "heading", level: 3, children: [{ kind: "text", text: "Three" }] },
    ]);
  });

  it("groups consecutive bullets into one list", () => {
    expect(parseBlocks("- a\n* **b**\n\n- c")).toEqual([
      { kind: "list", items: [[{ kind: "text", text: "a" }], [{ kind: "bold", children: [{ kind: "text", text: "b" }] }]] },
      { kind: "list", items: [[{ kind: "text", text: "c" }]] },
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
        kind: "tasks",
        items: [
          { checked: false, children: [{ kind: "text", text: "milk" }] },
          { checked: true, children: [{ kind: "bold", children: [{ kind: "text", text: "eggs" }] }] },
        ],
      },
      { kind: "list", items: [[{ kind: "text", text: "plain" }]] },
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

  it("does not number an image as a link", () => {
    expect(linksIn("![a](https://x.com/a.png) and https://b.com")).toEqual(["https://b.com"]);
  });
});

describe("linksIn", () => {
  it("lists distinct URLs in order, including ones inside marks", () => {
    expect(linksIn("https://a.com and **https://b.com** and https://a.com")).toEqual(["https://a.com", "https://b.com"]);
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

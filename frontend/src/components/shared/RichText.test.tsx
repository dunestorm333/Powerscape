// @vitest-environment jsdom
/* A gap after each typed line of a description, but not inside code or checklists. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RichText } from "./RichText";

afterEach(cleanup);

describe("RichText line gaps", () => {
  it("puts a gap block between typed lines of a paragraph, around formatted text too", () => {
    const { container } = render(<RichText text={"First line\nSecond **bold**\nThird"} />);
    const gaps = container.querySelectorAll("p [data-line-gap]");
    expect(gaps).toHaveLength(2);
    expect(container.querySelector("p strong")!.textContent).toBe("bold");
    expect(container.querySelector("p")!.textContent).toBe("First lineSecond boldThird");
  });

  it("adds no gap to a single line, a fenced code block or a checklist", () => {
    const { container } = render(<RichText text={"One line\n\n```\na\nb\n```\n\n- [ ] one\n- [x] two"} />);
    expect(container.querySelectorAll("[data-line-gap]")).toHaveLength(0);
    expect(container.querySelector("pre")!.textContent).toBe("a\nb");
  });
});

describe("RichText nested lists", () => {
  it("renders nested bullets, numbers and checkboxes inside their parent items with the next marker", () => {
    const { container } = render(<RichText text={"- top\n  - inner\n    1. first\n- [x] done\n  - [ ] sub"} />);
    const top = container.querySelector("ul[data-depth='0']")!;
    expect(top.className).toContain("list-[disc]");
    const inner = top.querySelector(":scope > li > ul[data-depth='1']")!;
    expect(inner.className).toContain("list-[circle]");
    expect(inner.querySelector(":scope > li")!.firstChild!.textContent).toBe("inner");
    const ordered = inner.querySelector("ol[data-depth='2']")!;
    expect(ordered.getAttribute("start")).toBe("1");
    expect(ordered.className).toContain("list-[lower-roman]");
    const done = screen.getByRole("checkbox", { name: "done" }) as HTMLInputElement;
    const sub = screen.getByRole("checkbox", { name: "sub" }) as HTMLInputElement;
    expect(sub.closest("ul[data-depth='1']")!.closest("li")!.contains(done)).toBe(true);
    expect(done.checked).toBe(true);
    expect(sub.checked).toBe(false);
  });
});

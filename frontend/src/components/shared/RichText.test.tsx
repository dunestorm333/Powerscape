// @vitest-environment jsdom
/* Phase 6.22: a gap after each typed line of a description, but not inside code or checklists. */
import { cleanup, render } from "@testing-library/react";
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

// @vitest-environment jsdom
/* The description editor's formatting controls and shortcuts, Tab and Shift+Tab indenting lines, and Esc leaving it. */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RichTextEditor } from "./RichTextEditor";

afterEach(cleanup);

function Harness({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return <RichTextEditor label="Description" value={value} onChange={setValue} />;
}

function openEditor(initial: string) {
  render(<Harness initial={initial} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit description" }));
  return screen.getByRole("textbox", { name: "Description" }) as HTMLTextAreaElement;
}

describe("RichTextEditor formatting toolbar", () => {
  it("has a button for every control, each tooltip naming its shortcut", () => {
    openEditor("");
    const expected: [string, string][] = [
      ["Bold", "Bold (Ctrl+B)"],
      ["Strikethrough", "Strikethrough (Ctrl+Shift+X)"],
      ["Inline code", "Inline code (Ctrl+E)"],
      ["Link", "Link (Ctrl+K)"],
      ["Heading 1", "Heading 1 (Ctrl+Alt+1)"],
      ["Heading 2", "Heading 2 (Ctrl+Alt+2)"],
      ["Heading 3", "Heading 3 (Ctrl+Alt+3)"],
      ["Bulleted list", "Bulleted list (Ctrl+Shift+8)"],
      ["Numbered list", "Numbered list (Ctrl+Shift+7)"],
      ["Checklist", "Checklist (Ctrl+Shift+9)"],
      ["Quote", "Quote (Ctrl+Shift+.)"],
      ["Code block", "Code block"],
      ["Horizontal rule", "Horizontal rule"],
    ];
    for (const [name, title] of expected) expect(screen.getByRole("button", { name }).getAttribute("title")).toBe(title);
  });

  it("applies each control to the caret's line or the selection", () => {
    const box = openEditor("item");
    const click = (name: string, start: number, end = start) => {
      box.setSelectionRange(start, end);
      fireEvent.click(screen.getByRole("button", { name }));
    };
    click("Heading 2", 2);
    expect(box.value).toBe("## item");
    click("Heading 2", 4);
    expect(box.value).toBe("item");
    click("Bulleted list", 0);
    expect(box.value).toBe("- item");
    click("Numbered list", 3);
    expect(box.value).toBe("1. item");
    click("Checklist", 3);
    expect(box.value).toBe("- [ ] item");
    click("Checklist", 7);
    expect(box.value).toBe("item");
    click("Quote", 0);
    expect(box.value).toBe("> item");
    click("Quote", 3);
    expect(box.value).toBe("item");
    click("Strikethrough", 0, 4);
    expect(box.value).toBe("~~item~~");
    expect(box.value.slice(box.selectionStart, box.selectionEnd)).toBe("item");
    click("Strikethrough", 2, 6);
    click("Inline code", 0, 4);
    expect(box.value).toBe("`item`");
    click("Inline code", 1, 5);
    click("Link", 0, 4);
    expect(box.value).toBe("[item](url)");
    expect(box.value.slice(box.selectionStart, box.selectionEnd)).toBe("url");
    click("Link", 2);
    expect(box.value).toBe("item");
    click("Code block", 0, 4);
    expect(box.value).toBe("```\nitem\n```");
    click("Code block", 5);
    expect(box.value).toBe("item");
    click("Horizontal rule", 4);
    expect(box.value).toBe("item\n---\n");
    expect(document.activeElement).toBe(box);
  });

  it("formats from the keyboard", () => {
    const box = openEditor("word");
    const press = (init: Partial<KeyboardEventInit>) => fireEvent.keyDown(box, { ctrlKey: true, ...init });
    box.setSelectionRange(0, 4);
    press({ key: "X", shiftKey: true });
    expect(box.value).toBe("~~word~~");
    press({ key: "X", shiftKey: true });
    press({ key: "e" });
    expect(box.value).toBe("`word`");
    press({ key: "e" });
    press({ key: "k" });
    expect(box.value).toBe("[word](url)");
    box.setSelectionRange(2, 2);
    press({ key: "k" });
    press({ key: "@", code: "Digit2", altKey: true });
    expect(box.value).toBe("## word");
    press({ key: "@", code: "Digit2", altKey: true });
    press({ key: "&", code: "Digit7", shiftKey: true });
    expect(box.value).toBe("1. word");
    press({ key: "*", code: "Digit8", shiftKey: true });
    expect(box.value).toBe("- word");
    press({ key: "(", code: "Digit9", shiftKey: true });
    expect(box.value).toBe("- [ ] word");
    press({ key: ">", code: "Period", shiftKey: true });
    expect(box.value).toBe("> - [ ] word");
  });

  describe("in a narrow space", () => {
    // The toolbar's slot reports a narrow width; jsdom lays nothing out, so everything else is 0.
    beforeEach(() => {
      Object.defineProperty(HTMLElement.prototype, "clientWidth", {
        configurable: true,
        get(this: HTMLElement) {
          return this.hasAttribute("data-toolbar-slot") ? 140 : 0;
        },
      });
    });
    afterEach(() => {
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    });

    it("moves the buttons that don't fit behind a More formatting button", () => {
      const box = openEditor("item");
      const toolbar = screen.getByRole("toolbar", { name: "Formatting" });
      expect(within(toolbar).getByRole("button", { name: "Bold" })).toBeTruthy();
      expect(within(toolbar).queryByRole("button", { name: "Checklist" })).toBeNull();
      const more = within(toolbar).getByRole("button", { name: "More formatting" });
      fireEvent.click(more);
      expect(more.getAttribute("aria-expanded")).toBe("true");
      const list = screen.getByRole("group", { name: "More formatting" });
      expect(within(list).getByRole("button", { name: /Heading 1/ }).textContent).toContain("Ctrl+Alt+1");
      box.setSelectionRange(0, 0);
      fireEvent.click(within(list).getByRole("button", { name: /Checklist/ }));
      expect(box.value).toBe("- [ ] item");
      expect(more.getAttribute("aria-expanded")).toBe("false");
    });

    it("closes the list on the first Esc and leaves the editor on the next", () => {
      const box = openEditor("item");
      fireEvent.click(screen.getByRole("button", { name: "More formatting" }));
      fireEvent.keyDown(box, { key: "Escape" });
      expect(screen.getByRole("button", { name: "More formatting" }).getAttribute("aria-expanded")).toBe("false");
      expect(screen.getByRole("textbox", { name: "Description" })).toBe(box);
      fireEvent.keyDown(box, { key: "Escape" });
      expect(screen.queryByRole("textbox")).toBeNull();
    });
  });
});

describe("RichTextEditor indentation", () => {
  it("indents the caret's line on Tab and outdents it on Shift+Tab, keeping focus in the box", () => {
    const box = openEditor("- a\n- b");
    box.setSelectionRange(6, 6);
    fireEvent.keyDown(box, { key: "Tab" });
    expect(box.value).toBe("- a\n  - b");
    expect(document.activeElement).toBe(box);
    expect(box.selectionStart).toBe(8);
    fireEvent.keyDown(box, { key: "Tab", shiftKey: true });
    expect(box.value).toBe("- a\n- b");
    expect(document.activeElement).toBe(box);
  });

  it("indents every selected line", () => {
    const box = openEditor("- a\n- b\n- c");
    box.setSelectionRange(0, 11);
    fireEvent.keyDown(box, { key: "Tab" });
    expect(box.value).toBe("  - a\n  - b\n  - c");
    expect([box.selectionStart, box.selectionEnd]).toEqual([2, 17]);
  });

  it("has indent and outdent buttons in the toolbar", () => {
    const box = openEditor("- a");
    fireEvent.click(screen.getByRole("button", { name: "Indent" }));
    expect(box.value).toBe("  - a");
    fireEvent.click(screen.getByRole("button", { name: "Outdent" }));
    expect(box.value).toBe("- a");
  });

  it("leaves the editor on Esc, focusing the formatted view, without the Esc reaching anything around it", () => {
    let outer = 0;
    render(
      <div
        onKeyDown={() => {
          outer += 1;
        }}
      >
        <Harness initial={"- a\n  - b"} />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit description" }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Description" }), { key: "Escape" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit description" }));
    expect(outer).toBe(0);
  });
});

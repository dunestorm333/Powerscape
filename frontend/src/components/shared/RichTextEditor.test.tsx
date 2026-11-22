// @vitest-environment jsdom
/* Tab and Shift+Tab indent lines in the description editor, and Esc leaves it. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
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

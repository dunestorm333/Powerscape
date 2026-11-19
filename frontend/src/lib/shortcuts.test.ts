import { describe, expect, it } from "vitest";
import { createShortcutMatcher, isTyping } from "./shortcuts";

const plain = (key: string) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false });
const shift = (key: string) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: true });

/** Convenience: the action from a plain key press. */
const act = (m: ReturnType<typeof createShortcutMatcher>, key: string) => m.handle(plain(key), null).action;

describe("isTyping", () => {
  it("is false outside a DOM or for non-editable targets", () => {
    expect(isTyping(null)).toBe(false);
  });

  it("is true for editable elements when the DOM exists", () => {
    if (typeof HTMLElement === "undefined") return;
    for (const tag of ["INPUT", "TEXTAREA", "SELECT"] as const) {
      expect(isTyping(document.createElement(tag))).toBe(true);
    }
    const div = document.createElement("div");
    div.contentEditable = "true";
    expect(isTyping(div)).toBe(true);
    expect(isTyping(document.createElement("button"))).toBe(false);
  });
});

describe("shortcut matcher", () => {
  it("resolves single-key shortcuts", () => {
    const m = createShortcutMatcher();
    // "/" is not here: the SearchHud owns the search hotkeys (Ctrl+F and "/").
    expect(act(m, "/")).toBe(null);
    expect(act(m, "n")).toBe("new-project");
    expect(act(m, "?")).toBe("help");
  });

  it("resolves Gmail-style chords", () => {
    const m = createShortcutMatcher({ isAdmin: () => true });
    expect(act(m, "g")).toBe(null);
    expect(act(m, "r")).toBe("roadmap");
    expect(act(m, "g")).toBe(null);
    expect(act(m, "b")).toBe("board");
    expect(act(m, "g")).toBe(null);
    expect(act(m, "l")).toBe("backlog");
    expect(act(m, "g")).toBe(null);
    expect(act(m, "m")).toBe("team-board");
    expect(act(m, "g")).toBe(null);
    expect(act(m, "t")).toBe("team");
    expect(act(m, "g")).toBe(null);
    expect(act(m, "a")).toBe("archived");
    expect(act(m, "g")).toBe(null);
    expect(act(m, "s")).toBe("settings");
  });

  it("ignores the Settings chord for members, leaving the other chords alone", () => {
    const m = createShortcutMatcher({ isAdmin: () => false });
    expect(act(m, "g")).toBe(null);
    expect(act(m, "s")).toBe(null);
    expect(act(m, "g")).toBe(null);
    expect(act(m, "t")).toBe("team");
    // Without a role at all, the admin page stays closed too.
    expect(act(createShortcutMatcher(), "g")).toBe(null);
  });

  it("reports a pending (go mode) chord", () => {
    const m = createShortcutMatcher();
    expect(m.handle(plain("g"), null)).toEqual({ action: null, pending: true });
    // Modifier and non-printable keys keep it armed.
    expect(m.handle(plain("Control"), null).pending).toBe(true);
    expect(m.handle(plain("Shift"), null).pending).toBe(true);
    // The second key resolves it and leaves go mode.
    expect(m.handle(plain("r"), null)).toEqual({ action: "roadmap", pending: false });
  });

  it("clears a pending chord on an unrelated key", () => {
    const m = createShortcutMatcher();
    m.handle(plain("g"), null);
    expect(m.handle(plain("x"), null)).toEqual({ action: null, pending: false });
    // The chord is gone: a following r is not a navigation.
    expect(act(m, "r")).toBe(null);
  });

  it("cancels a pending chord on Escape", () => {
    const m = createShortcutMatcher();
    m.handle(plain("g"), null);
    expect(m.handle(plain("Escape"), null)).toEqual({ action: null, pending: false });
    expect(act(m, "r")).toBe(null);
  });

  it("ignores modifier keys and modifiers", () => {
    const m = createShortcutMatcher();
    const ctrl = { key: "n", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false };
    expect(m.handle(ctrl, null).action).toBe(null);
    expect(m.handle(plain("Control"), null).action).toBe(null);
    expect(m.handle(plain("Escape"), null).action).toBe(null);
  });

  it("allows the shifted '?' key but keeps other shortcuts unshifted", () => {
    const m = createShortcutMatcher();
    // "?" is typed as Shift+/ — it must still open help.
    expect(m.handle(shift("?"), null).action).toBe("help");
    // Shifted letters are different keys and must not trigger a shortcut.
    expect(m.handle(shift("N"), null).action).toBe(null);
    expect(m.handle(shift("n"), null).action).toBe(null);
  });

  it("does not chord through Shift", () => {
    const m = createShortcutMatcher();
    m.handle(shift("G"), null);
    expect(m.handle(shift("R"), null)).toEqual({ action: null, pending: false });
  });

  it("times a chord out", () => {
    let time = 0;
    const m = createShortcutMatcher({ chordTimeoutMs: 1000, now: () => time });
    expect(m.handle(plain("g"), null).pending).toBe(true);
    time = 1500;
    // The chord has expired: r is not navigation.
    expect(m.handle(plain("r"), null)).toEqual({ action: null, pending: false });
  });

  it("matches keys case-insensitively", () => {
    const m = createShortcutMatcher();
    expect(m.handle(plain("G"), null).pending).toBe(true);
    expect(m.handle(plain("R"), null).action).toBe("roadmap");
  });
});

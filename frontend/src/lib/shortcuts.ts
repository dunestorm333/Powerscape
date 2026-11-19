/**
 * Keyboard shortcuts. Global, so they only fire while focus is not
 * in an editable element and no modifier is held. Single keys are `n` (new project) and `?`
 * (shortcuts help); Gmail-style chords are `g` then `r`/`b`/`l`/`m`/`t`/`a`/`s` for the seven sections.
 * The search hotkeys (`/` and Ctrl+F) are not routed here: the SearchHud handles them itself,
 * because which key was pressed decides the scope a search starts in.
 *
 * The matcher is a small state machine so the `g` chord can be tested with an injectable clock. It
 * also reports whether a chord is currently armed (`pending`), which the caller uses to show an
 * on-screen "go mode" hint while it waits for the second key.
 */

export type ShortcutAction =
  | "new-project"
  | "help"
  | "roadmap"
  | "board"
  | "backlog"
  | "team-board"
  | "team"
  | "archived"
  | "settings";

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

const SINGLE: Record<string, ShortcutAction> = {
  n: "new-project",
  "?": "help",
};

const CHORD: Record<string, ShortcutAction> = {
  r: "roadmap",
  b: "board",
  l: "backlog",
  m: "team-board",
  t: "team",
  a: "archived",
  s: "settings",
};

/** Chord actions only system admins can use (their pages are admin-only); members' keys are ignored. */
export const ADMIN_ONLY_ACTIONS: readonly ShortcutAction[] = ["settings"];

/** How long a `g` chord stays armed (and its on-screen hint stays up) before it is forgotten. */
export const CHORD_TIMEOUT_MS = 5000;

/** The result of feeding one key event to the matcher. */
export interface ShortcutResult {
  /** The action to run now, or null. */
  action: ShortcutAction | null;
  /** True while a `g` chord is armed and waiting for its second key ("go mode"). */
  pending: boolean;
}

/** True when focus is in a text field or other editable element, where shortcuts keep their usual meaning. */
export function isTyping(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export interface ShortcutMatcher {
  /** Feed it a keydown event's key/modifiers and target; returns the action to run and the chord state. */
  handle(e: KeyLike, target: EventTarget | null): ShortcutResult;
}

export function createShortcutMatcher(opts?: {
  chordTimeoutMs?: number;
  now?: () => number;
  /** Whether the signed-in user is a system admin; without it the admin-only chords are ignored. */
  isAdmin?: () => boolean;
}): ShortcutMatcher {
  const isAdmin = opts?.isAdmin ?? (() => false);
  const chordTimeoutMs = opts?.chordTimeoutMs ?? CHORD_TIMEOUT_MS;
  const now = opts?.now ?? (() => Date.now());
  let pendingSince: number | null = null;

  return {
    handle(e, target) {
      const none = (pending: boolean): ShortcutResult => ({ action: null, pending });

      // Ctrl/Meta/Alt combos and typing are left alone; neither disturbs an armed chord.
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(target)) return none(pendingSince !== null);

      const key = e.key.toLowerCase();

      // Escape cancels a pending chord.
      if (key === "escape") {
        pendingSince = null;
        return { action: null, pending: false };
      }

      // Bare modifier and other non-printable keys leave an armed chord armed.
      if (key.length !== 1) return none(pendingSince !== null);

      // "?" is typed with Shift; every other shortcut is unshifted.
      const shifted = e.shiftKey && key !== "?";

      // "g" arms the chord (unshifted only).
      if (key === "g" && !shifted) {
        pendingSince = now();
        return { action: null, pending: true };
      }

      // A pending chord resolves on a valid option within the timeout, else it is cancelled.
      if (pendingSince !== null) {
        let chorded = !shifted ? CHORD[key] : undefined;
        if (chorded !== undefined && ADMIN_ONLY_ACTIONS.includes(chorded) && !isAdmin()) chorded = undefined;
        if (chorded !== undefined && now() - pendingSince <= chordTimeoutMs) {
          pendingSince = null;
          return { action: chorded, pending: false };
        }
        pendingSince = null;
      }

      return { action: shifted ? null : (SINGLE[key] ?? null), pending: false };
    },
  };
}

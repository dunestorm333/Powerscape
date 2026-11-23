import {
  Bold,
  Code,
  Ellipsis,
  Heading1,
  Heading2,
  Heading3,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  SquareCode,
  Strikethrough,
  TextQuote,
  Underline,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { crossFade, pageIn, pageOut } from "../../lib/animations";
import {
  insertRule,
  toggleCodeBlock,
  toggleHeading,
  toggleLink,
  toggleList,
  toggleMark,
  toggleQuote,
  type Edit,
} from "../../lib/richText";
import { ESC_LOCAL } from "./Menu";

/** A formatting command: an edit of the text and its selection, or null when nothing changes. */
export type FormatEdit = (value: string, start: number, end: number) => Edit | null;

/** A key chord with Ctrl or ⌘. Letters match by `key`, digits and punctuation by `code`, which Shift and Alt don't change. */
interface Chord {
  key?: string;
  code?: string;
  shift?: boolean;
  alt?: boolean;
}

export interface FormatTool {
  id: string;
  label: string;
  Icon: LucideIcon;
  /** The shortcut as shown in the tooltip. */
  keys?: string;
  chord?: Chord;
  /** Tools without an edit (indent and outdent) are handled by the editor itself. */
  edit?: FormatEdit;
}

const mark =
  (m: Parameters<typeof toggleMark>[3]): FormatEdit =>
  (value, start, end) =>
    toggleMark(value, start, end, m);

/** The toolbar's buttons, in groups divided by a line. */
export const TOOL_GROUPS: FormatTool[][] = [
  [
    { id: "bold", label: "Bold", Icon: Bold, keys: "Ctrl+B", chord: { key: "b" }, edit: mark("bold") },
    { id: "italic", label: "Italic", Icon: Italic, keys: "Ctrl+I", chord: { key: "i" }, edit: mark("italic") },
    { id: "underline", label: "Underline", Icon: Underline, keys: "Ctrl+U", chord: { key: "u" }, edit: mark("underline") },
    { id: "strike", label: "Strikethrough", Icon: Strikethrough, keys: "Ctrl+Shift+X", chord: { key: "x", shift: true }, edit: mark("strike") },
    { id: "code", label: "Inline code", Icon: Code, keys: "Ctrl+E", chord: { key: "e" }, edit: mark("code") },
    { id: "link", label: "Link", Icon: Link, keys: "Ctrl+K", chord: { key: "k" }, edit: toggleLink },
  ],
  [1, 2, 3].map((level) => ({
    id: `h${level}`,
    label: `Heading ${level}`,
    Icon: [Heading1, Heading2, Heading3][level - 1]!,
    keys: `Ctrl+Alt+${level}`,
    chord: { code: `Digit${level}`, alt: true },
    edit: (value: string, start: number, end: number) => toggleHeading(value, start, end, level),
  })),
  [
    { id: "bullets", label: "Bulleted list", Icon: List, keys: "Ctrl+Shift+8", chord: { code: "Digit8", shift: true }, edit: (v, s, e) => toggleList(v, s, e, "bullet") },
    { id: "numbers", label: "Numbered list", Icon: ListOrdered, keys: "Ctrl+Shift+7", chord: { code: "Digit7", shift: true }, edit: (v, s, e) => toggleList(v, s, e, "ordered") },
    { id: "checks", label: "Checklist", Icon: ListChecks, keys: "Ctrl+Shift+9", chord: { code: "Digit9", shift: true }, edit: (v, s, e) => toggleList(v, s, e, "tasks") },
  ],
  [
    { id: "quote", label: "Quote", Icon: TextQuote, keys: "Ctrl+Shift+.", chord: { code: "Period", shift: true }, edit: toggleQuote },
    { id: "codeblock", label: "Code block", Icon: SquareCode, edit: toggleCodeBlock },
    { id: "rule", label: "Horizontal rule", Icon: Minus, edit: insertRule },
  ],
  [
    { id: "outdent", label: "Outdent", Icon: IndentDecrease, keys: "Shift+Tab" },
    { id: "indent", label: "Indent", Icon: IndentIncrease, keys: "Tab" },
  ],
];

const ALL_TOOLS = TOOL_GROUPS.flat();

/** The tool whose shortcut the key event is, if any. */
export function toolForKey(e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">): FormatTool | undefined {
  if (!(e.metaKey || e.ctrlKey)) return undefined;
  return ALL_TOOLS.find(({ chord }) => {
    if (!chord || e.shiftKey !== !!chord.shift || e.altKey !== !!chord.alt) return false;
    return chord.key ? e.key.toLowerCase() === chord.key : e.code === chord.code;
  });
}

/** Every shortcut, for the text box's aria-keyshortcuts. */
export const KEY_SHORTCUTS = ALL_TOOLS.flatMap((t) => (t.keys ? [t.keys.replace(/Ctrl/g, "Control")] : [])).join(" ");

const title = (tool: FormatTool) => (tool.keys ? `${tool.label} (${tool.keys})` : tool.label);

// Widths of the toolbar's parts, in pixels, to work out how many buttons fit.
const BUTTON = 24;
const DIVIDER = 5;
const GAP = 2;
const FRAME = 6;

type Entry = { tool: FormatTool; group: number } | { divider: true; group: number };

const ENTRIES: Entry[] = TOOL_GROUPS.flatMap((tools, group) => [
  ...(group > 0 ? [{ divider: true as const, group }] : []),
  ...tools.map((tool) => ({ tool, group })),
]);

const widthOf = (entries: Entry[], more: boolean) => {
  const parts = entries.map((e) => ("tool" in e ? BUTTON : DIVIDER));
  if (more) parts.push(BUTTON);
  return FRAME + parts.reduce((a, b) => a + b, 0) + GAP * Math.max(0, parts.length - 1);
};

/** The buttons that fit in `width` pixels, and the rest, by group, for the "more" list. */
export function fitTools(width: number | null): { shown: Entry[]; hidden: FormatTool[][] } {
  if (!width || widthOf(ENTRIES, false) <= width) return { shown: ENTRIES, hidden: [] };
  // The longest run of buttons that fits beside the "more" button, never ending on a divider.
  const prefix = (count: number) => {
    let shown = ENTRIES.slice(0, count);
    while (shown.length > 0 && !("tool" in shown[shown.length - 1]!)) shown = shown.slice(0, -1);
    return shown;
  };
  let count = ENTRIES.length - 1;
  while (count > 0 && widthOf(prefix(count), true) > width) count--;
  const shown = prefix(count);
  const hidden: FormatTool[][] = [];
  let group = -1;
  for (const entry of ENTRIES.slice(shown.length)) {
    if (!("tool" in entry)) continue;
    if (entry.group === group) hidden[hidden.length - 1]!.push(entry.tool);
    else hidden.push([entry.tool]);
    group = entry.group;
  }
  return { shown, hidden };
}

const BUTTON_CLASS = "grid size-6 shrink-0 place-items-center rounded text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100";

/**
 * The description editor's formatting buttons. It fills the space it is given and shows as many
 * buttons as fit there; the rest go behind a "More formatting" button that opens them as a list.
 * Buttons keep focus in the text box (they act on its selection), so the text box stays the
 * keyboard's home and each tool's shortcut is in its tooltip.
 */
export function FormattingToolbar({
  onTool,
  moreOpen,
  setMoreOpen,
  popoverRef,
}: {
  onTool: (tool: FormatTool) => void;
  moreOpen: boolean;
  setMoreOpen: (open: boolean) => void;
  popoverRef: RefObject<HTMLDivElement | null>;
}) {
  const reduced = useReducedMotion() ?? false;
  const slot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  const [moreButton, setMoreButton] = useState<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    const el = slot.current;
    if (!el) return;
    setWidth(el.clientWidth || null);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth || null));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { shown, hidden } = fitTools(width);
  const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();

  return (
    // Inline-size containment: the slot's width comes from the row, never from the buttons inside
    // it, so a parent that sizes to its content can't grow to fit every button and stop the collapse.
    <div ref={slot} data-toolbar-slot className="flex min-w-8 flex-1 justify-end [contain:inline-size]">
      <motion.div
        initial={reduced ? { opacity: 0 } : { opacity: 0, y: 3 }}
        animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
        exit={{ opacity: 0, transition: reduced ? crossFade : pageOut }}
        transition={reduced ? crossFade : pageIn}
        className="mb-1 inline-flex shrink-0 items-center gap-0.5 rounded-md border border-zinc-700 bg-zinc-950/60 p-0.5"
        role="toolbar"
        aria-label="Formatting"
      >
        {shown.map((entry, i) =>
          "tool" in entry ? (
            <button
              key={entry.tool.id}
              type="button"
              aria-label={entry.tool.label}
              title={title(entry.tool)}
              onMouseDown={keepFocus}
              onClick={() => onTool(entry.tool)}
              className={BUTTON_CLASS}
            >
              <entry.tool.Icon size={14} aria-hidden />
            </button>
          ) : (
            <span key={`divider-${i}`} aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-zinc-700" />
          ),
        )}
        {hidden.length > 0 && (
          <button
            ref={setMoreButton}
            type="button"
            aria-label="More formatting"
            title="More formatting"
            aria-haspopup="true"
            aria-expanded={moreOpen}
            onMouseDown={keepFocus}
            onClick={() => setMoreOpen(!moreOpen)}
            className={`${BUTTON_CLASS} ${moreOpen ? "bg-zinc-800 text-zinc-100" : ""}`}
          >
            <Ellipsis size={14} aria-hidden />
          </button>
        )}
      </motion.div>
      <AnimatePresence>
        {moreOpen && hidden.length > 0 && moreButton && (
          <MoreList
            key="more"
            groups={hidden}
            trigger={moreButton}
            listRef={popoverRef}
            onTool={(tool) => {
              setMoreOpen(false);
              onTool(tool);
            }}
            onClose={() => setMoreOpen(false)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

const EDGE = 8;

/**
 * The tools that didn't fit, as a list under the "more" button. It is portalled into the dialog
 * around the editor (or the page), so a sheet's scrolling body can't clip it, and is flipped and
 * clamped to stay on screen. A click elsewhere, a scroll or a resize closes it.
 */
function MoreList({
  groups,
  trigger,
  listRef,
  onTool,
  onClose,
}: {
  groups: FormatTool[][];
  trigger: HTMLElement;
  listRef: RefObject<HTMLDivElement | null>;
  onTool: (tool: FormatTool) => void;
  onClose: () => void;
}) {
  const reduced = useReducedMotion() ?? false;
  const present = useIsPresent();
  const container = trigger.closest<HTMLElement>('[role="dialog"]') ?? document.body;
  const body = container === document.body;
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number; transformOrigin: string } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const live = useRef(present);
  live.current = present;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const rect = list.getBoundingClientRect();
    const box = body ? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight } : container.getBoundingClientRect();
    const minX = Math.max(box.left, 0) + EDGE;
    const minY = Math.max(box.top, 0) + EDGE;
    const maxX = Math.min(box.right, window.innerWidth) - EDGE;
    const maxY = Math.min(box.bottom, window.innerHeight) - EDGE;
    const maxHeight = Math.max(maxY - minY, 0);
    const height = Math.min(rect.height, maxHeight);
    const b = trigger.getBoundingClientRect();
    const up = b.bottom + 4 + height > maxY;
    const x = Math.max(minX, Math.min(b.right - rect.width, maxX - rect.width));
    const y = Math.max(minY, Math.min(up ? b.top - 4 - height : b.bottom + 4, maxY - height));
    const transformOrigin = `${up ? "bottom" : "top"} right`;
    setPos(
      body
        ? { left: x, top: y, maxHeight, transformOrigin }
        : {
            left: x - box.left + container.scrollLeft - container.clientLeft,
            top: y - box.top + container.scrollTop - container.clientTop,
            maxHeight,
            transformOrigin,
          },
    );
  }, [trigger, container, body, listRef]);

  useEffect(() => {
    const close = () => {
      if (live.current) closeRef.current();
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!listRef.current?.contains(t) && !trigger.contains(t)) close();
    };
    const onScroll = (e: Event) => {
      if (!listRef.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [trigger, listRef]);

  return createPortal(
    <motion.div
      ref={listRef}
      role="group"
      aria-label="More formatting"
      {...ESC_LOCAL}
      onClick={(e) => e.stopPropagation()}
      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
      exit={reduced ? { opacity: 0, transition: crossFade } : { opacity: 0, scale: 0.96, transition: pageOut }}
      transition={reduced ? crossFade : pageIn}
      className={`${body ? "fixed" : "absolute"} z-50 w-max max-w-[calc(100vw-1rem)] min-w-48 overflow-y-auto rounded-lg border border-zinc-700 bg-zinc-900 p-1 text-sm shadow-xl ${
        present ? "" : "pointer-events-none"
      }`}
      style={pos ?? { top: 0, left: 0, visibility: "hidden" }}
    >
      {groups.map((tools, g) => (
        <div key={g}>
          {g > 0 && <div role="separator" className="my-1 h-px bg-zinc-800" />}
          {tools.map((tool) => (
            <button
              key={tool.id}
              type="button"
              title={title(tool)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onTool(tool)}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-zinc-200 transition-colors hover:bg-zinc-800"
            >
              <tool.Icon size={14} aria-hidden className="shrink-0 text-zinc-400" />
              <span className="min-w-0 flex-1 truncate">{tool.label}</span>
              {tool.keys && <span className="shrink-0 pl-3 text-xs text-zinc-500">{tool.keys}</span>}
            </button>
          ))}
        </div>
      ))}
    </motion.div>,
    container,
  );
}

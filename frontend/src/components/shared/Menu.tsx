import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { crossFade, pageIn, pageOut } from "../../lib/animations";

/*
 * A small accessible action menu (role="menu"), opened from its own button (`Menu`) or at the
 * cursor by right-clicking an element (`useContextMenu`). Both share one list: arrow keys move
 * between items, Enter/Space choose, Esc or a click outside closes and returns focus to where it
 * was. The list is portalled out of scrolling columns so it is never clipped: a button menu into
 * the nearest MenuPortal container (the focus panel), a context menu into the surrounding dialog
 * (a modal dialog's focus trap ignores anything outside it) or the page body. It is flipped and
 * clamped to stay on screen.
 */

export type MenuEntry =
  | { label: string; onSelect: () => void; icon?: ReactNode; disabled?: boolean; danger?: boolean }
  | { heading: string }
  | "separator";

const PortalContext = createContext<HTMLElement | null>(null);

/** Elements marked with this attribute handle Esc themselves; the focus panel ignores it there. */
export const ESC_LOCAL = { "data-esc-local": "" } as const;

export function MenuPortal({ container, children }: { container: HTMLElement | null; children: ReactNode }) {
  return <PortalContext.Provider value={container}>{children}</PortalContext.Provider>;
}

/** Below a button, right-aligned with it; or at a point, opening down and to the right. */
type Anchor = { button: HTMLElement } | { x: number; y: number };

const EDGE = 8;
const ITEMS = '[role="menuitem"]:not([disabled])';

export function Menu({
  label,
  trigger,
  items,
  className = "",
}: {
  /** Accessible name of the trigger button. */
  label: string;
  trigger: ReactNode;
  items: MenuEntry[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const container = useContext(PortalContext) ?? (typeof document !== "undefined" ? document.body : null);

  return (
    <>
      <button
        ref={setButton}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className={className}
        onClick={() => setOpen(!open)}
      >
        {trigger}
      </button>
      <AnimatePresence>
        {open && container && button && (
          <MenuList
            label={label}
            items={items}
            anchor={{ button }}
            container={container}
            returnTo={button}
            onClose={() => setOpen(false)}
          />
        )}
      </AnimatePresence>
    </>
  );
}

/** Right-clicks on these keep the browser's own menu (copy, paste, open link, spelling). */
const NATIVE = 'input, textarea, select, a[href], [contenteditable=""], [contenteditable="true"]';

type ContextOpen = { x: number; y: number; container: HTMLElement; returnTo: HTMLElement | null };

/**
 * A menu opened by right-clicking an element, at the cursor. Spread `onContextMenu` on the element
 * and render `menu` inside it. Pass the same items as the element's "…" button so both show one list.
 */
export function useContextMenu(label: string, items: MenuEntry[], enabled: boolean) {
  const [open, setOpen] = useState<ContextOpen | null>(null);

  const onContextMenu = (e: ReactMouseEvent<HTMLElement>) => {
    if (!enabled) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest(NATIVE)) return;
    // Selected text keeps the native menu, so it can be copied.
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.anchorNode && e.currentTarget.contains(sel.anchorNode)) return;
    e.preventDefault();
    // A nested element's menu is its own: the element around it must not open one too.
    e.stopPropagation();
    const container = e.currentTarget.closest<HTMLElement>('[role="dialog"]') ?? document.body;
    const active = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setOpen({ x: e.clientX, y: e.clientY, container, returnTo: active });
  };

  const menu: ReactNode = (
    <AnimatePresence>
      {open && (
        <MenuList
          key={`${open.x},${open.y}`}
          label={label}
          items={items}
          anchor={open}
          container={open.container}
          returnTo={open.returnTo}
          onClose={() => setOpen(null)}
        />
      )}
    </AnimatePresence>
  );

  return { onContextMenu, menu, open: open !== null };
}

function MenuList({
  label,
  items,
  anchor,
  container,
  returnTo,
  onClose,
}: {
  label: string;
  items: MenuEntry[];
  anchor: Anchor;
  container: HTMLElement;
  /** Focus goes back here when the menu closes from the keyboard or a chosen item. */
  returnTo: HTMLElement | null;
  onClose: () => void;
}) {
  const reduced = useReducedMotion() ?? false;
  const present = useIsPresent();
  const listRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number; transformOrigin: string } | null>(null);
  const body = container === document.body;
  const trigger = "button" in anchor ? anchor.button : null;
  const px = "button" in anchor ? 0 : anchor.x;
  const py = "button" in anchor ? 0 : anchor.y;

  // A list fading out ignores the page, so it can't close the one that replaced it.
  const live = useRef(present);
  live.current = present;
  const close = (refocus: boolean) => {
    if (!live.current) return;
    onClose();
    if (refocus && returnTo?.isConnected) returnTo.focus();
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  // Place the list, flipping it up (or a point menu left) when it would run past the visible part
  // of its container, then clamp it inside. It is only as tall as its items, and scrolls only when
  // they don't fit in that visible part.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const rect = list.getBoundingClientRect();
    const width = rect.width;
    const box = body ? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight } : container.getBoundingClientRect();
    const minX = Math.max(box.left, 0) + EDGE;
    const minY = Math.max(box.top, 0) + EDGE;
    const maxX = Math.min(box.right, window.innerWidth) - EDGE;
    const maxY = Math.min(box.bottom, window.innerHeight) - EDGE;
    const maxHeight = Math.max(maxY - minY, 0);
    // The items' full height, even if an earlier placement capped the list.
    const natural = Math.max(rect.height, list.scrollHeight + list.offsetHeight - list.clientHeight);
    const height = Math.min(natural, maxHeight);
    let x: number, y: number, up: boolean, left: boolean;
    if (trigger) {
      const b = trigger.getBoundingClientRect();
      left = true;
      x = b.right - width;
      up = b.bottom + 4 + height > maxY;
      y = up ? b.top - 4 - height : b.bottom + 4;
    } else {
      left = px + width > maxX;
      up = py + height > maxY;
      x = left ? px - width : px;
      y = up ? py - height : py;
    }
    x = Math.max(minX, Math.min(x, maxX - width));
    y = Math.max(minY, Math.min(y, maxY - height));
    const transformOrigin = `${up ? "bottom" : "top"} ${left ? "right" : "left"}`;
    // In the page body the list is fixed to the viewport; elsewhere it is placed inside its container.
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
  }, [trigger, px, py, container, body]);

  // Focus the first item once the list is placed (it is hidden until then, and can't take focus).
  useEffect(() => {
    if (pos) listRef.current?.querySelector<HTMLElement>(ITEMS)?.focus({ preventScroll: true });
  }, [pos]);

  // A click elsewhere, a scroll or a resize closes it: the list doesn't move with what it opened from.
  useEffect(() => {
    const outside = (t: EventTarget | null) => !listRef.current?.contains(t as Node) && !trigger?.contains(t as Node);
    const onDown = (e: MouseEvent) => {
      if (outside(e.target)) closeRef.current(false);
    };
    const onScroll = (e: Event) => {
      if (!listRef.current?.contains(e.target as Node)) closeRef.current(false);
    };
    const onResize = () => closeRef.current(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [trigger]);

  function onKeyDown(e: KeyboardEvent) {
    const all = [...(listRef.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = e.key === "ArrowDown" ? (i + 1) % all.length : (i - 1 + all.length) % all.length;
      all[next]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      all[e.key === "Home" ? 0 : all.length - 1]?.focus();
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  return createPortal(
    <motion.div
      ref={listRef}
      role="menu"
      aria-label={label}
      {...ESC_LOCAL}
      onKeyDown={onKeyDown}
      // The list belongs to its opener in React's tree but not on the page: its clicks stay here.
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
      exit={reduced ? { opacity: 0, transition: crossFade } : { opacity: 0, scale: 0.96, transition: pageOut }}
      transition={reduced ? crossFade : pageIn}
      className={`${body ? "fixed" : "absolute"} z-50 min-w-48 overflow-y-auto rounded-lg border border-zinc-700 bg-zinc-900 p-1 text-sm shadow-xl ${
        present ? "" : "pointer-events-none"
      }`}
      style={pos ?? { top: 0, left: 0, visibility: "hidden" }}
    >
      {items.map((item, i) =>
        item === "separator" ? (
          <div key={i} role="separator" className="my-1 h-px bg-zinc-800" />
        ) : "heading" in item ? (
          <div key={i} className="px-2.5 pt-1.5 pb-0.5 text-[11px] font-semibold tracking-wide text-zinc-500 uppercase">
            {item.heading}
          </div>
        ) : (
          <button
            key={i}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left outline-none focus-visible:outline-none disabled:opacity-40 ${
              item.danger ? "text-rose-300 hover:bg-rose-500/15 focus:bg-rose-500/15" : "text-zinc-200 hover:bg-zinc-800 focus:bg-zinc-800"
            }`}
            onClick={() => {
              close(true);
              item.onSelect();
            }}
          >
            {item.icon}
            {item.label}
          </button>
        ),
      )}
    </motion.div>,
    container,
  );
}

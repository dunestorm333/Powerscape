import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

/*
 * A small accessible action menu: a button that opens a list of items (role="menu").
 * Arrow keys move between items, Enter/Space choose, Esc or a click outside closes and returns
 * focus to the button. The list is portalled into the nearest MenuPortal container (the focus
 * panel), so it is not clipped by scrolling columns and stays inside the dialog's focus trap.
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
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const container = useContext(PortalContext) ?? (typeof document !== "undefined" ? document.body : null);

  const close = (refocus = true) => {
    setOpen(false);
    setPos(null);
    if (refocus) buttonRef.current?.focus();
  };

  // Place the list under the button (right-aligned), flipping up when there's no room below.
  useLayoutEffect(() => {
    if (!open || !buttonRef.current || !container || !listRef.current) return;
    const b = buttonRef.current.getBoundingClientRect();
    const c = container.getBoundingClientRect();
    const list = listRef.current.getBoundingClientRect();
    const below = b.bottom + 4 + list.height <= c.bottom - 8;
    const top = below ? b.bottom - c.top + 4 : Math.max(8, b.top - c.top - 4 - list.height);
    const left = Math.max(8, Math.min(b.right - c.left - list.width, c.width - list.width - 8));
    setPos({ top, left });
  }, [open, container]);

  // Focus the first item once the list is placed (it is hidden until then, and can't take focus).
  useEffect(() => {
    if (open && pos) listRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
  }, [open, pos]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!listRef.current?.contains(t) && !buttonRef.current?.contains(t)) close(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function onKeyDown(e: KeyboardEvent) {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
      items[next]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      items[e.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className={className}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        {trigger}
      </button>
      {open &&
        container &&
        createPortal(
          <div
            ref={listRef}
            role="menu"
            aria-label={label}
            {...ESC_LOCAL}
            onKeyDown={onKeyDown}
            className="absolute z-50 max-h-80 min-w-48 overflow-y-auto rounded-lg border border-zinc-700 bg-zinc-900 p-1 text-sm shadow-xl"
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
                    close();
                    item.onSelect();
                  }}
                >
                  {item.icon}
                  {item.label}
                </button>
              ),
            )}
          </div>,
          container,
        )}
    </>
  );
}

import type { WorkspaceDTO } from "@powerscape/shared";
import { Check, ChevronDown, Plus, Users } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useSwitchFromSwitcher } from "../../hooks/useWorkspaceNavigation";
import { useMe } from "../../queries/useAuth";
import { canManageMembers, useCurrentWorkspace, useWorkspaces } from "../../queries/useWorkspaces";
import { ManageMembersDialog, NewWorkspaceDialog } from "./WorkspaceDialogs";

const ITEM =
  "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-zinc-200 outline-none hover:bg-zinc-800 focus:bg-zinc-800 focus-visible:outline-none";

/**
 * A workspace's badge text: the first letter of each of its first three unique words, so one to
 * three letters ("Default" → "D", "My Project" → "MP", "Research and Development" → "RAD"). Words
 * repeated in any case count once, and punctuation is skipped.
 */
export function workspaceInitials(name: string): string {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  const unique = [...new Map(words.map((w) => [w.toLocaleLowerCase(), w])).values()];
  if (unique.length === 0) return "?";
  return unique
    .slice(0, 3)
    .map((w) => [...w][0])
    .join("")
    .toLocaleUpperCase();
}

/**
 * The header's workspace badge, first in the breadcrumb: the current workspace's initials, its full
 * name on a wide enough window (truncated when long), and a chevron; the full name is always in its
 * tooltip and accessible name. It opens a list of the user's
 * workspaces (alphabetical, a tick on the current one), then "New workspace…" for the Global Admin
 * and "Manage members…" for the Global Admin and the workspace's admins. Arrow keys, Home and End
 * move through it, Enter chooses, Esc or a click outside closes it. The list lives in a portal,
 * placed from the trigger, so the header can't clip it; the workspace part of it scrolls when long.
 */
export function WorkspaceSwitcher() {
  const me = useMe();
  const { data: workspaces } = useWorkspaces();
  const current = useCurrentWorkspace();
  const { switchTo } = useSwitchFromSwitcher();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const [dialog, setDialog] = useState<"new" | "members" | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const reduce = useReducedMotion();
  const listRef = useRef<HTMLDivElement>(null);

  const isGlobalAdmin = me.systemRole === "global_admin";
  const list = workspaces ?? [];
  const canManage = current !== null && canManageMembers(me, current);
  const label = current?.name ?? (workspaces === undefined ? "Workspace" : "No workspace");

  const close = (refocus = true) => {
    setOpen(false);
    setPos(null);
    if (refocus) buttonRef.current?.focus();
  };

  // Under the trigger, kept inside the window; the list's height is capped by the room below.
  useLayoutEffect(() => {
    if (!open || !buttonRef.current || !listRef.current) return;
    const b = buttonRef.current.getBoundingClientRect();
    const width = listRef.current.getBoundingClientRect().width;
    const left = Math.max(8, Math.min(b.left, window.innerWidth - width - 8));
    const top = b.bottom + 4;
    setPos({ top, left, maxHeight: Math.max(160, window.innerHeight - top - 8) });
  }, [open]);

  // Focus the current workspace (else the first item) once the list is placed.
  useEffect(() => {
    if (!open || !pos) return;
    const items = listRef.current?.querySelectorAll<HTMLElement>("[data-switcher-item]");
    const checked = listRef.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    (checked ?? items?.[0])?.focus();
  }, [open, pos]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!listRef.current?.contains(t) && !buttonRef.current?.contains(t)) close(false);
    };
    const onResize = () => close(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  function onTriggerKeyDown(e: KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
    }
  }

  function onListKeyDown(e: KeyboardEvent) {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-switcher-item]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length === 0) return;
      const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
      items[next]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      items[e.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  function choose(workspace: WorkspaceDTO) {
    close();
    if (workspace.id !== current?.id) switchTo(workspace.id);
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-workspace-switcher
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Workspace: ${label}. Switch workspace`}
        title={label}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={onTriggerKeyDown}
        className="flex shrink-0 items-center gap-1 rounded-md px-1 py-0.5 font-semibold text-current hover:bg-current/10 focus-visible:outline-2 focus-visible:outline-current"
      >
        <span
          aria-hidden
          data-workspace-badge
          className="flex h-6 min-w-6 items-center justify-center overflow-hidden rounded-md border border-current/30 bg-current/10 px-1 text-[11px] leading-none font-bold tracking-wide"
        >
          {/* The new workspace's initials roll up into the badge as the old ones leave. */}
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={current?.id ?? "none"}
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: -8 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
            >
              {current ? workspaceInitials(current.name) : "–"}
            </motion.span>
          </AnimatePresence>
        </span>
        {/* The full name beside the badge on a wide window; long names truncate (the title has it all). */}
        {current && (
          <span data-workspace-name className="hidden max-w-48 truncate pl-0.5 text-sm lg:block">
            {current.name}
          </span>
        )}
        <ChevronDown size={14} aria-hidden className="shrink-0 opacity-70" />
      </button>
      {open &&
        createPortal(
          <div
            ref={listRef}
            role="menu"
            aria-label="Workspaces"
            data-esc-local=""
            onKeyDown={onListKeyDown}
            className="fixed z-[60] flex w-max max-w-[min(20rem,calc(100vw-1rem))] min-w-56 flex-col rounded-lg border border-zinc-700 bg-zinc-900 p-1 text-sm text-zinc-200 shadow-xl"
            style={pos ? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight } : { top: 0, left: 0, visibility: "hidden" }}
          >
            <div className="min-h-0 overflow-y-auto" data-switcher-list>
              {list.length === 0 ? (
                <p className="px-2.5 py-1.5 text-zinc-400">You aren't in any workspace yet. Ask an admin to add you.</p>
              ) : (
                list.map((w) => {
                  const isCurrent = w.id === current?.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isCurrent}
                      data-switcher-item
                      title={w.name}
                      className={ITEM}
                      onClick={() => choose(w)}
                    >
                      <span className="flex w-4 shrink-0 justify-center" aria-hidden>
                        {isCurrent && <Check size={14} />}
                      </span>
                      <span className="min-w-0 truncate">{w.name}</span>
                    </button>
                  );
                })
              )}
            </div>
            {(isGlobalAdmin || canManage) && (
              <div className="shrink-0">
                <div role="separator" className="my-1 h-px bg-zinc-800" />
                {isGlobalAdmin && (
                  <button
                    type="button"
                    role="menuitem"
                    data-switcher-item
                    className={ITEM}
                    onClick={() => {
                      close(false);
                      setDialog("new");
                    }}
                  >
                    <Plus size={14} aria-hidden className="shrink-0" /> New workspace…
                  </button>
                )}
                {canManage && (
                  <button
                    type="button"
                    role="menuitem"
                    data-switcher-item
                    className={ITEM}
                    onClick={() => {
                      close(false);
                      setDialog("members");
                    }}
                  >
                    <Users size={14} aria-hidden className="shrink-0" /> Manage members…
                  </button>
                )}
              </div>
            )}
          </div>,
          document.body,
        )}
      <NewWorkspaceDialog
        open={dialog === "new"}
        onClose={() => setDialog(null)}
        onCreated={(workspace) => switchTo(workspace.id)}
        returnFocus={() => buttonRef.current}
      />
      {current && (
        <ManageMembersDialog workspace={current} open={dialog === "members"} onClose={() => setDialog(null)} returnFocus={() => buttonRef.current} />
      )}
    </>
  );
}

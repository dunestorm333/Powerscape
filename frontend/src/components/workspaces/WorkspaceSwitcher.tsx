import type { WorkspaceDTO } from "@powerscape/shared";
import { Check, ChevronDown, Plus, Users } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useSwitchFromSwitcher } from "../../hooks/useWorkspaceNavigation";
import { useMe } from "../../queries/useAuth";
import { canManageMembers, useCurrentWorkspace, useWorkspaces } from "../../queries/useWorkspaces";
import { ManageMembersDialog, NewWorkspaceDialog } from "./WorkspaceDialogs";

const ITEM =
  "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-zinc-200 outline-none hover:bg-zinc-800 focus:bg-zinc-800 focus-visible:outline-none";

/**
 * A workspace's badge text: the first letters of its first two words ("My Project" → "MP"), or the
 * first two letters of a one-word name ("Default" → "DE"). Punctuation is skipped.
 */
export function workspaceInitials(name: string): string {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length === 0) return "?";
  const letters = words.length === 1 ? [...words[0]!].slice(0, 2) : [[...words[0]!][0], [...words[1]!][0]];
  return letters.join("").toLocaleUpperCase();
}

/**
 * The header breadcrumb's first item: a badge with the current workspace's initials and a chevron;
 * the full name is in its tooltip and accessible name. It opens a list
 * of the user's workspaces (alphabetical, a tick on the current one), then "New workspace…" for the
 * Global Admin and "Manage members…" for the Global Admin and the workspace's admins. Arrow keys,
 * Home and End move through it, Enter chooses, Esc or a click outside closes it. The list lives
 * in a portal, placed from the trigger, so the header's truncating breadcrumb can't clip it; the
 * workspace part of it scrolls when long.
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
          className="flex h-6 min-w-6 items-center justify-center rounded-md border border-current/30 bg-current/10 px-1 text-[11px] leading-none font-bold tracking-wide"
        >
          {current ? workspaceInitials(current.name) : "–"}
        </span>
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

import { useNavigate } from "@tanstack/react-router";
import type { NotificationDTO } from "@powerscape/shared";
import { Bell, CheckCheck } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { errorMessage } from "../../api/client";
import { badgeText, bellLabel, notificationTarget } from "../../lib/notifications";
import { useMarkAllNotificationsRead, useMarkNotificationRead, useNotifications, useNotificationStream } from "../../queries/useNotifications";
import { useUiStore } from "../../stores/uiStore";
import { Button, ErrorText } from "../shared/ui";
import { NotificationItem } from "./NotificationItem";
import { useOpenInWorkspace } from "../../hooks/useWorkspaceNavigation";
import { useMe } from "../../queries/useAuth";

/**
 * The header bell: unread count badge and a popover list of the user's notifications.
 * Choosing one marks it read and opens what it is about (project, phase or task). Arrow keys move
 * through the list; Esc or a click elsewhere closes it and returns focus to the bell.
 */
export function NotificationBell() {
  useNotificationStream();
  const [open, setOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const reduced = useReducedMotion() ?? false;
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const headingId = useId();
  const navigate = useNavigate();
  const toast = useUiStore((s) => s.toast);
  const setPhaseToFocus = useUiStore((s) => s.setPhaseToFocus);
  const openIn = useOpenInWorkspace();
  const me = useMe();

  // The badge always counts from the full list; the panel may show unread only.
  const all = useNotifications(false);
  const shown = useNotifications(unreadOnly);
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const unread = all.data?.pages[0]?.unreadCount ?? 0;
  const items = shown.data?.pages.flatMap((p) => p.notifications) ?? [];
  const badge = badgeText(unread);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // Focus moves into the panel when it opens: the first notification, else the panel itself.
  useEffect(() => {
    if (!open) return;
    const first = panelRef.current?.querySelector<HTMLElement>("[data-notification-item]");
    (first ?? panelRef.current)?.focus();
    // Only on open; later list updates (polling) must not steal focus.
  }, [open]);

  function activate(n: NotificationDTO) {
    if (n.readAt === null) markRead.mutate(n.id, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) });
    // Being added to a workspace opens it.
    if (n.entityType === "workspace" && n.type === "workspace_member_added") {
      close(false);
      openIn(n.entityId, () => undefined);
      return;
    }
    const target = notificationTarget(n);
    if (!target) return;
    close(false);
    // One from another workspace switches to it first.
    openIn(n.workspaceId, () => go(target));
  }

  function go(target: NonNullable<ReturnType<typeof notificationTarget>>) {
    const projectId = String(target.projectId);
    // A comment mention also carries `comment`: the sheet scrolls to it (notificationPath's links).
    const comment = target.commentId !== undefined ? { comment: target.commentId } : {};
    if (target.taskId !== undefined && target.backlog) {
      void navigate({ to: "/backlog", search: { task: target.taskId, ...comment } });
    } else if (target.taskId !== undefined && target.personal) {
      void navigate({ to: "/board", search: { task: target.taskId, ...comment } });
    } else if (target.taskId !== undefined) {
      void navigate({ to: "/projects/$projectId/tasks/$taskId", params: { projectId, taskId: String(target.taskId) }, search: comment });
    } else {
      if (target.phaseId !== undefined) setPhaseToFocus(target.phaseId);
      void navigate({ to: "/projects/$projectId", params: { projectId } });
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const list = [...(panelRef.current?.querySelectorAll<HTMLElement>("[data-notification-item]") ?? [])];
    if (list.length === 0) return;
    e.preventDefault();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : e.key === "ArrowDown" ? Math.min(list.length - 1, i + 1) : Math.max(0, i - 1);
    list[next]?.focus();
  }

  const now = Date.now();

  return (
    <div
      ref={wrapRef}
      className="relative"
      onBlur={(e) => {
        // Tabbing out of the bell and its panel closes it.
        if (open && !wrapRef.current?.contains(e.relatedTarget as Node | null) && e.relatedTarget !== null) close(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        data-app-bell
        aria-label={bellLabel(unread)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        className="relative rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-100"
      >
        <Bell size={17} aria-hidden />
        {badge && (
          <span
            className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] leading-none font-semibold text-white tabular-nums ring-2 ring-zinc-950"
            aria-hidden
          >
            {badge}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            ref={panelRef}
            id={panelId}
            role="dialog"
            aria-labelledby={headingId}
            tabIndex={-1}
            onKeyDown={onKeyDown}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.15 }}
            className="absolute top-full right-0 z-50 mt-2 flex max-h-[min(32rem,calc(100vh-5rem))] w-[min(24rem,calc(100vw-1.5rem))] origin-top-right flex-col overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 text-zinc-100 shadow-2xl outline-none"
          >
            <div className="flex items-center justify-between gap-2 border-b border-zinc-800 px-3 py-2.5">
              <h2 id={headingId} className="font-semibold">
                Notifications
              </h2>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-pressed={unreadOnly}
                  onClick={() => setUnreadOnly((v) => !v)}
                  className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                    unreadOnly ? "bg-indigo-500/15 text-indigo-300" : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                  }`}
                >
                  Unread only
                </button>
                <Button
                  variant="ghost"
                  className="px-2 py-1 text-xs"
                  disabled={unread === 0 || markAll.isPending}
                  onClick={() => markAll.mutate(undefined, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) })}
                >
                  <CheckCheck size={14} aria-hidden /> Mark all read
                </Button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {shown.isLoading ? (
                <p className="px-3 py-6 text-center text-zinc-500">Loading…</p>
              ) : shown.error ? (
                <div className="p-2">
                  <ErrorText error={shown.error} />
                </div>
              ) : items.length === 0 ? (
                <div className="px-3 py-8 text-center">
                  <Bell size={20} className="mx-auto mb-2 text-zinc-600" aria-hidden />
                  <p className="font-medium text-zinc-300">{unreadOnly ? "You're all caught up" : "No notifications yet"}</p>
                  <p className="mt-1 text-xs text-zinc-500">
                    Project milestones, phases you can start, tasks handed to you and task reminders show up here.
                  </p>
                </div>
              ) : (
                <ul aria-labelledby={headingId} className="space-y-0.5">
                  {items.map((n) => (
                    <NotificationItem
                      key={n.id}
                      notification={n}
                      now={now}
                      onActivate={activate}
                      workspaceLabel={n.workspaceId !== null && n.workspaceId !== me.currentWorkspaceId ? n.workspaceName : null}
                    />
                  ))}
                </ul>
              )}
              {shown.hasNextPage && (
                <div className="p-1.5">
                  <Button className="w-full" disabled={shown.isFetchingNextPage} onClick={() => void shown.fetchNextPage()}>
                    {shown.isFetchingNextPage ? "Loading…" : "Show older"}
                  </Button>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

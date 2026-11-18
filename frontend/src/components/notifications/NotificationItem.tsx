import type { NotificationDTO } from "@powerscape/shared";
import { AtSign, Bell, CircleCheck, Clock, OctagonAlert, type LucideIcon } from "lucide-react";
import { notificationTarget, notificationText, relativeTime, type NotificationText } from "../../lib/notifications";

const TONE: Record<NotificationText["tone"], { icon: LucideIcon; className: string }> = {
  info: { icon: Bell, className: "bg-indigo-500/15 text-indigo-300" },
  success: { icon: CircleCheck, className: "bg-emerald-500/15 text-emerald-300" },
  warning: { icon: Clock, className: "bg-amber-500/15 text-amber-300" },
  danger: { icon: OctagonAlert, className: "bg-rose-500/15 text-rose-300" },
};

/** One notification: icon by tone, text built from type + payload (as text only), time and unread state. */
export function NotificationItem({
  notification,
  now,
  onActivate,
  workspaceLabel = null,
}: {
  notification: NotificationDTO;
  now: number;
  onActivate: (n: NotificationDTO) => void;
  /** The workspace it came from, shown when that isn't the current one. */
  workspaceLabel?: string | null;
}) {
  const text = notificationText(notification);
  const tone = TONE[text.tone];
  // A comment mention reads as an @ rather than the generic bell.
  const Icon = notification.type === "comment_mention" ? AtSign : tone.icon;
  const className = tone.className;
  const unread = notification.readAt === null;
  const linked = notificationTarget(notification) !== null || notification.entityType === "workspace";
  const when = relativeTime(notification.createdAt, now);

  return (
    <li>
      <button
        type="button"
        data-notification-item
        onClick={() => onActivate(notification)}
        className={`flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-zinc-800/70 focus-visible:bg-zinc-800/70 ${
          unread ? "" : "opacity-75"
        }`}
        title={linked ? "Open" : undefined}
      >
        <span className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full ${className}`} aria-hidden>
          <Icon size={14} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block leading-snug break-words ${unread ? "font-semibold text-zinc-100" : "text-zinc-300"}`}>
            {unread && <span className="sr-only">Unread: </span>}
            {text.title}
          </span>
          {text.detail && <span className="mt-0.5 block text-xs break-words text-zinc-400">{text.detail}</span>}
          {workspaceLabel && (
            <span data-notification-workspace className="mt-0.5 block truncate text-xs text-zinc-500" title={`In ${workspaceLabel}`}>
              In {workspaceLabel}
            </span>
          )}
          {when && (
            <time className="mt-0.5 block text-xs text-zinc-500" dateTime={notification.createdAt}>
              {when}
            </time>
          )}
        </span>
        {unread && <span className="mt-2 size-2 shrink-0 rounded-full bg-indigo-400" aria-hidden />}
      </button>
    </li>
  );
}

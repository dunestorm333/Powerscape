import type { FastifyInstance } from "fastify";
import type { Sql } from "../db/postgres.js";
import { requireUser } from "../middleware/auth.js";
import { CHANGE_CHANNEL, type ChangeKind } from "./changeStream.js";
import { NOTIFICATION_CHANNEL, type NotificationAnnouncement } from "./notificationService.js";

/**
 * Live updates: the header bell holds a server-sent-events connection open, and is told two
 * things. `event: notification` when a notification was written for its user (`notify` announces
 * on a Postgres channel, one message per recipient); its data is a `NotificationEventDTO`: the id, title,
 * text and link a system notification needs, and whether the user's Browser switch for the type is on. `event: changed` when any data change
 * commits (`announceChange` announces on a second channel, payload: `[kind, actorUserId]`): every
 * connection hears it except the actor's, whose tab already refetched what it wrote. Every
 * instance listens to both channels and forwards to the connections it holds, so it works with
 * several replicas and never announces a change that rolled back. A `changed` event carries no data
 * beyond what to refetch; the clients do that.
 */

const HEARTBEAT_MS = 25_000;
/** How long change announcements keep arriving before they are merged into one event. */
const CHANGE_MERGE_MS = 100;

type Send = (event: string, data: string) => void;

export class NotificationHub {
  private readonly clients = new Map<number, Set<Send>>();
  private readonly closers = new Set<() => void>();

  add(userId: number, send: Send, close: () => void): () => void {
    const set = this.clients.get(userId) ?? new Set<Send>();
    set.add(send);
    this.clients.set(userId, set);
    this.closers.add(close);
    return () => {
      set.delete(send);
      if (set.size === 0) this.clients.delete(userId);
      this.closers.delete(close);
    };
  }

  /** Sends `event` (a `NotificationEventDTO`) to every connection of the recipient. */
  publish(userId: number, event: NotificationAnnouncement["event"]): void {
    const data = JSON.stringify(event);
    for (const send of this.clients.get(userId) ?? []) send("notification", data);
  }

  /** Tells every connection except `except`'s users (the actors, who already refetched). */
  broadcast(event: string, data: string, except: ReadonlySet<number> = new Set()): void {
    for (const [id, set] of this.clients) {
      if (except.has(id)) continue;
      for (const send of set) send(event, data);
    }
  }

  closeAll(): void {
    this.clients.clear();
    for (const close of [...this.closers]) close();
    this.closers.clear();
  }
}

export function notificationStreamRoutes(app: FastifyInstance, { db }: { db: Sql }): void {
  const hub = new NotificationHub();
  // Listening is best effort: without it the bell still polls, and live updates fall back to the
  // refetch on the next reconnect or window focus.
  const listening = db
    .listen(NOTIFICATION_CHANNEL, (payload) => {
      try {
        const a = JSON.parse(payload) as Partial<NotificationAnnouncement> | null;
        if (a && typeof a.userId === "number" && a.event && typeof a.event.id === "number") hub.publish(a.userId, a.event);
      } catch {
        // A malformed announcement is ignored.
      }
    })
    .catch((err: unknown) => {
      app.log.error({ err }, "Can't listen for notifications; the bell falls back to polling");
      return null;
    });

  // Changes are merged: one batch can audit dozens of rows, and a burst of announcements becomes
  // one `changed` event carrying every kind seen in the window.
  const kinds = new Set<ChangeKind | string>();
  const actors = new Set<number>();
  let merge: ReturnType<typeof setTimeout> | undefined;
  const changeListening = db
    .listen(CHANGE_CHANNEL, (payload) => {
      let kind: string;
      let actor: number;
      try {
        const announcement: unknown = JSON.parse(payload);
        if (!Array.isArray(announcement)) return;
        const [k, a] = announcement as [unknown, unknown];
        if (typeof k !== "string" || typeof a !== "number") return;
        kind = k;
        actor = a;
      } catch {
        return; // A malformed announcement is ignored.
      }
      kinds.add(kind);
      actors.add(actor);
      if (merge) return;
      merge = setTimeout(() => {
        merge = undefined;
        const data = JSON.stringify({ kinds: [...kinds] });
        const except = new Set(actors);
        kinds.clear();
        actors.clear();
        hub.broadcast("changed", data, except);
      }, CHANGE_MERGE_MS);
      merge.unref();
    })
    .catch((err: unknown) => {
      app.log.error({ err }, "Can't listen for changes; other viewers won't see them live");
      return null;
    });

  app.stopOnClose.push(async () => {
    if (merge) clearTimeout(merge);
    hub.closeAll();
    await (await listening)?.unlisten();
    await (await changeListening)?.unlisten();
  });

  app.get("/api/notifications/stream", (req, reply) => {
    const user = requireUser(req);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write("retry: 5000\n\n");
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), HEARTBEAT_MS);
    heartbeat.unref();
    const remove = hub.add(
      user.id,
      (event, data) => res.write(`event: ${event}\ndata: ${data}\n\n`),
      () => res.end(),
    );
    res.on("close", () => {
      clearInterval(heartbeat);
      remove();
    });
  });
}

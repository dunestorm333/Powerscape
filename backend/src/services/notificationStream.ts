import type { FastifyInstance } from "fastify";
import type { Sql } from "../db/postgres.js";
import { requireUser } from "../middleware/auth.js";
import { parseClientId } from "./requestContext.js";
import { CHANGE_CHANNEL, type ChangeKind } from "./changeStream.js";
import { NOTIFICATION_CHANNEL, type NotificationAnnouncement } from "./notificationService.js";

/**
 * Live updates: the header bell holds a server-sent-events connection open, and is told two
 * things. `event: notification` when a notification was written for its user (`notify` announces
 * on a Postgres channel, one message per recipient); its data is a `NotificationEventDTO`: the id, title,
 * text and link a system notification needs. `event: changed` when any data change
 * commits (`announceChange` announces on a second channel, payload: `[kind, actorUserId, audience,
 * originClientId]`): the connections of the people it is for hear it (a workspace's members and the
 * Global Admin, one user for Personal Board, or everyone), except the one tab that made it, which already
 * refetched what it wrote. The actor's other tabs hear it, and so do all of them when the change
 * came through MCP (no tab), so a write by an assistant shows in the app at once. Every
 * instance listens to both channels and forwards to the connections it holds, so it works with
 * several replicas and never announces a change that rolled back. A `changed` event carries no data
 * beyond what to refetch; the clients do that.
 */

const HEARTBEAT_MS = 25_000;
/** How long change announcements keep arriving before they are merged into one event. */
const CHANGE_MERGE_MS = 100;

type Send = (event: string, data: string) => void;

/**
 * One change announcement: what changed, who changed it, who it is for ("w:<id>", "u:<id>" or
 * null), and the browser tab it came from (null for MCP and background work).
 */
export interface PendingChange {
  kind: string;
  actor: number;
  audience: string | null;
  origin?: string | null;
}

/**
 * Which changes each connected user may hear: those whose audience includes them (everyone; their
 * own; or a workspace they are a member of, or any workspace for the Global Admin). Their own
 * changes included: which of their tabs made one is decided per connection (`changedKinds`).
 */
export function routeChanges(
  changes: readonly PendingChange[],
  users: readonly number[],
  members: ReadonlyMap<number, ReadonlySet<number>>,
  globalAdmins: ReadonlySet<number>,
): Map<number, PendingChange[]> {
  const result = new Map<number, PendingChange[]>();
  for (const userId of users) {
    const heard = changes.filter((c) => {
      const a = c.audience;
      return (
        a === null ||
        a === `u:${userId}` ||
        (a.startsWith("w:") && (globalAdmins.has(userId) || (members.get(Number(a.slice(2)))?.has(userId) ?? false)))
      );
    });
    if (heard.length > 0) result.set(userId, heard);
  }
  return result;
}

/** The kinds one connection is told about: every change but those its own tab made. */
export function changedKinds(changes: readonly PendingChange[], clientId: string | null): string[] {
  const kinds = new Set<string>();
  for (const c of changes) {
    if (clientId !== null && c.origin === clientId) continue;
    kinds.add(c.kind);
  }
  return [...kinds];
}

interface Connection {
  send: Send;
  clientId: string | null;
}

export class NotificationHub {
  private readonly clients = new Map<number, Set<Connection>>();
  private readonly closers = new Set<() => void>();

  /** Holds a connection of `userId`; `clientId` is its browser tab's id, when it sent one. */
  add(userId: number, send: Send, close: () => void, clientId: string | null = null): () => void {
    const set = this.clients.get(userId) ?? new Set<Connection>();
    const connection: Connection = { send, clientId };
    set.add(connection);
    this.clients.set(userId, set);
    this.closers.add(close);
    return () => {
      set.delete(connection);
      if (set.size === 0) this.clients.delete(userId);
      this.closers.delete(close);
    };
  }

  /** Sends `event` (a `NotificationEventDTO`) to every connection of the recipient. */
  publish(userId: number, event: NotificationAnnouncement["event"]): void {
    const data = JSON.stringify(event);
    for (const c of this.clients.get(userId) ?? []) c.send("notification", data);
  }

  /** Tells every connection except `except`'s users (the actors, who already refetched). */
  broadcast(event: string, data: string, except: ReadonlySet<number> = new Set()): void {
    for (const [id, set] of this.clients) {
      if (except.has(id)) continue;
      for (const c of set) c.send(event, data);
    }
  }

  /** The users with an open connection. */
  connectedUsers(): number[] {
    return [...this.clients.keys()];
  }

  /** Sends an event to every connection of one user. */
  send(userId: number, event: string, data: string): void {
    for (const c of this.clients.get(userId) ?? []) c.send(event, data);
  }

  /** Tells each of a user's connections which kinds changed, leaving out what that tab did itself. */
  sendChanges(userId: number, changes: readonly PendingChange[]): void {
    for (const c of this.clients.get(userId) ?? []) {
      const kinds = changedKinds(changes, c.clientId);
      if (kinds.length > 0) c.send("changed", JSON.stringify({ kinds }));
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
  // one `changed` event per listener carrying every kind they may see in the window.
  let pending: PendingChange[] = [];
  let merge: ReturnType<typeof setTimeout> | undefined;
  const flush = async () => {
    const changes = pending;
    pending = [];
    const users = hub.connectedUsers();
    if (users.length === 0) return;
    const workspaceIds = [...new Set(changes.flatMap((c) => (c.audience?.startsWith("w:") ? [Number(c.audience.slice(2))] : [])))];
    const members = new Map<number, Set<number>>();
    let globalAdmins = new Set<number>();
    if (workspaceIds.length > 0) {
      for (const row of await db<{ workspace_id: number; user_id: number }[]>`
        SELECT workspace_id, user_id FROM workspace_members WHERE workspace_id = ANY(${workspaceIds}::int[])`) {
        members.set(row.workspace_id, (members.get(row.workspace_id) ?? new Set<number>()).add(row.user_id));
      }
      globalAdmins = new Set((await db<{ id: number }[]>`SELECT id FROM users WHERE system_role = 'global_admin'`).map((r) => r.id));
    }
    for (const [userId, heard] of routeChanges(changes, users, members, globalAdmins)) {
      hub.sendChanges(userId, heard);
    }
  };
  const changeListening = db
    .listen(CHANGE_CHANNEL, (payload) => {
      try {
        const announcement: unknown = JSON.parse(payload);
        if (!Array.isArray(announcement)) return;
        const [k, a, audience, origin] = announcement as [unknown, unknown, unknown, unknown];
        if (typeof k !== "string" || typeof a !== "number") return;
        pending.push({
          kind: k as ChangeKind | string,
          actor: a,
          audience: typeof audience === "string" ? audience : null,
          origin: typeof origin === "string" ? origin : null,
        });
      } catch {
        return; // A malformed announcement is ignored.
      }
      if (merge) return;
      merge = setTimeout(() => {
        merge = undefined;
        flush().catch((err: unknown) => app.log.error({ err }, "Can't deliver a change to its viewers"));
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
      // The tab's id: its own changes are left out of what this connection hears.
      parseClientId((req.query as { client?: unknown } | undefined)?.client),
    );
    res.on("close", () => {
      clearInterval(heartbeat);
      remove();
    });
  });
}

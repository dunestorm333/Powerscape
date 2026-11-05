import type { FastifyInstance } from "fastify";
import type { Sql } from "../db/postgres.js";
import { requireUser } from "../middleware/auth.js";
import { NOTIFICATION_CHANNEL } from "./notificationService.js";

/**
 * Live notifications: the header bell holds a server-sent-events connection open, and is told
 * when a notification was written for its user. `notify` announces on a Postgres channel (at
 * commit), every instance listens to it and forwards to the connections it holds, so it works
 * with several replicas and never announces a change that rolled back. The stream carries no
 * data beyond "something new"; the client refetches its list.
 */

const HEARTBEAT_MS = 25_000;

type Send = (event: string) => void;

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

  publish(userIds: readonly number[]): void {
    for (const id of userIds) for (const send of this.clients.get(id) ?? []) send("notification");
  }

  closeAll(): void {
    for (const close of [...this.closers]) close();
  }
}

export function notificationStreamRoutes(app: FastifyInstance, { db }: { db: Sql }): void {
  const hub = new NotificationHub();
  // Listening is best effort: without it the bell still polls.
  const listening = db
    .listen(NOTIFICATION_CHANNEL, (payload) => {
      try {
        const ids: unknown = JSON.parse(payload);
        if (Array.isArray(ids)) hub.publish(ids.filter((id): id is number => typeof id === "number"));
      } catch {
        // A malformed announcement is ignored.
      }
    })
    .catch((err: unknown) => {
      app.log.error({ err }, "Can't listen for notifications; the bell falls back to polling");
      return null;
    });
  app.stopOnClose.push(async () => {
    hub.closeAll();
    await (await listening)?.unlisten();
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
      (event) => res.write(`event: ${event}\ndata: {}\n\n`),
      () => res.end(),
    );
    res.on("close", () => {
      clearInterval(heartbeat);
      remove();
    });
  });
}

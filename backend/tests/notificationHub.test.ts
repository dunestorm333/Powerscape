import { beforeEach, describe, expect, it } from "vitest";
import { NotificationHub } from "../src/services/notificationStream.js";

/*
 * The SSE hub's delivery rules, without a database: notifications go only to the
 * recipients' connections, and changes go to everyone except the actor's (their tab already
 * refetched what it wrote). The channel listening itself needs a real Postgres and is covered in
 * notifications.test.ts.
 */

type Out = { event: string; data: string };

const event = (id: number) => ({
  id,
  type: "task_overdue" as const,
  title: "T",
  text: null,
  link: "/projects/1",
});

let hub: NotificationHub;

/** Holds one connection under `id`, recording everything it is sent; returns its remove. */
function connect(id: number, out: Out[]): () => void {
  return hub.add(
    id,
    (event, data) => out.push({ event, data }),
    () => {},
  );
}

beforeEach(() => {
  hub = new NotificationHub();
});

describe("NotificationHub", () => {
  it("tells only the recipients of a notification, and every one of their connections", () => {
    const alice: Out[] = [];
    const bob: Out[] = [];
    connect(1, alice);
    const offSecondTab = connect(1, alice);
    connect(2, bob);
    hub.publish(1, event(7));
    const data = JSON.stringify(event(7));
    expect(alice).toEqual([
      { event: "notification", data },
      { event: "notification", data },
    ]);
    expect(bob).toEqual([]);
    offSecondTab();
    hub.publish(1, event(8));
    expect(alice).toHaveLength(3);
  });

  it("broadcasts a change to every viewer but the actors", () => {
    const actor: Out[] = [];
    const viewer: Out[] = [];
    const viewer2: Out[] = [];
    connect(1, actor);
    connect(2, viewer);
    connect(3, viewer2);
    hub.broadcast(
      "changed",
      JSON.stringify({ kinds: ["task", "comment"] }),
      new Set([1]),
    );
    expect(actor).toEqual([]);
    expect(viewer).toEqual([
      { event: "changed", data: '{"kinds":["task","comment"]}' },
    ]);
    expect(viewer2).toHaveLength(1);
  });

  it("closeAll ends every live connection and further sends go nowhere", () => {
    let closed = 0;
    const out: Out[] = [];
    hub.add(
      1,
      (event, data) => out.push({ event, data }),
      () => closed++,
    );
    hub.add(
      2,
      () => {},
      () => closed++,
    );
    hub.closeAll();
    expect(closed).toBe(2);
    hub.publish(1, event(9));
    hub.broadcast("changed", "{}");
    expect(out).toEqual([]);
  });
});

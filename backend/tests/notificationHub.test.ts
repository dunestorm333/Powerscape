import { beforeEach, describe, expect, it } from "vitest";
import { changedKinds, NotificationHub, routeChanges } from "../src/services/notificationStream.js";

/*
 * The SSE hub's delivery rules, without a database: notifications go only to the
 * recipients' connections, and changes go to everyone in their audience except the one tab that
 * made them (it already refetched what it wrote). The channel listening itself needs a real Postgres and is covered in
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

/** Holds one connection under `id` (from tab `clientId`), recording everything it is sent; returns its remove. */
function connect(id: number, out: Out[], clientId: string | null = null): () => void {
  return hub.add(
    id,
    (event, data) => out.push({ event, data }),
    () => {},
    clientId,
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

describe("routing changes to their audience", () => {
  it("reaches a workspace's members and the Global Admin, a board's owner, or everyone, the actor included", () => {
    const members = new Map([[10, new Set([1, 2])]]);
    const kinds = (userId: number) => changedKinds(routed.get(userId) ?? [], null);
    const routed = routeChanges(
      [
        { kind: "task", actor: 1, audience: "w:10" },
        { kind: "tag", actor: 2, audience: "u:2" },
        { kind: "team", actor: 9, audience: null },
      ],
      [1, 2, 3, 4],
      members,
      new Set([4]),
    );
    expect(kinds(1)).toEqual(["task", "team"]);
    expect(kinds(2)).toEqual(["task", "tag", "team"]);
    expect(kinds(3)).toEqual(["team"]);
    expect(kinds(4)).toEqual(["task", "team"]);
  });

  it("leaves a change out only for the tab it came from", () => {
    const changes = [
      { kind: "task", actor: 1, audience: null, origin: "tab-a" },
      { kind: "comment", actor: 1, audience: null, origin: null },
    ];
    expect(changedKinds(changes, "tab-a")).toEqual(["comment"]);
    expect(changedKinds(changes, "tab-b")).toEqual(["task", "comment"]);
    expect(changedKinds(changes, null)).toEqual(["task", "comment"]);
  });

  it("tells each of a user's tabs what the others and MCP changed, never what it did itself", () => {
    const writer: Out[] = [];
    const otherTab: Out[] = [];
    const noId: Out[] = [];
    connect(1, writer, "tab-a");
    connect(1, otherTab, "tab-b");
    connect(1, noId);
    hub.sendChanges(1, [{ kind: "task", actor: 1, audience: null, origin: "tab-a" }]);
    expect(writer).toEqual([]);
    expect(otherTab).toEqual([{ event: "changed", data: '{"kinds":["task"]}' }]);
    expect(noId).toHaveLength(1);
    // An MCP write (no tab) reaches every one of them, the actor's included.
    hub.sendChanges(1, [{ kind: "phase", actor: 1, audience: null, origin: null }]);
    expect(writer).toEqual([{ event: "changed", data: '{"kinds":["phase"]}' }]);
    expect(otherTab).toHaveLength(2);
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  NOTIFICATION_SETTING_DEFAULTS,
  type MeDTO,
  type NotificationListDTO,
  type NotificationTemplateDTO,
} from "@powerscape/shared";
import { transaction } from "../src/db/postgres.js";
import {
  effectiveSettings,
  loadTemplate,
} from "../src/services/notificationPreferences.js";
import { notify } from "../src/services/notificationService.js";
import { realPostgres } from "./db.js";
import {
  as,
  createPhase,
  createProject,
  createUser,
  setup,
  type TestContext,
} from "./helpers.js";

/**
 * The workspace notification template and per-user overrides, resolved in one place:
 * built-in defaults, then the template, then the user's own changes.
 */

let ctx: TestContext;
type U = { cookie: string; id: number };
let sam: U;

const me = async (cookie: string) =>
  (
    await as(ctx, cookie, { method: "GET", url: "/api/auth/me" })
  ).json() as MeDTO;
const patchMe = (cookie: string, payload: object) =>
  as(ctx, cookie, { method: "PATCH", url: "/api/auth/me", payload });
const patchTemplate = (cookie: string, payload: object) =>
  as(ctx, cookie, {
    method: "PATCH",
    url: "/api/notifications/template",
    payload,
  });
const inbox = async (u: U) =>
  (
    (
      await as(ctx, u.cookie, { method: "GET", url: "/api/notifications" })
    ).json() as NotificationListDTO
  ).notifications;

beforeEach(async () => {
  ctx = await setup();
  sam = await createUser(ctx, "sam@example.com");
});
afterEach(async () => {
  await ctx.app.close();
});

describe("the template", () => {
  it("is admin only, to read and to change", async () => {
    expect(
      (
        await as(ctx, sam.cookie, {
          method: "GET",
          url: "/api/notifications/template",
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await patchTemplate(sam.cookie, { dueSoon: false })).statusCode,
    ).toBe(403);
    expect(
      (
        await ctx.app.inject({
          method: "GET",
          url: "/api/notifications/template",
        })
      ).statusCode,
    ).toBe(401);
    const res = await as(ctx, ctx.admin, {
      method: "GET",
      url: "/api/notifications/template",
    });
    expect((res.json() as NotificationTemplateDTO).settings).toEqual(
      NOTIFICATION_SETTING_DEFAULTS,
    );
  });

  it("has an in-app and an email switch per type, plus lead times", () => {
    expect(NOTIFICATION_SETTING_DEFAULTS).toMatchObject({
      dueSoon: true,
      dueSoonEmail: true,
      dueSoonHours: 24,
    });
  });

  it("starts new users with its values, and a template edit moves users who have no override", async () => {
    const res = await patchTemplate(ctx.admin, {
      dueSoonHours: 4,
      overdue: false,
      assignedEmail: false,
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as NotificationTemplateDTO).customised).toEqual({
      dueSoonHours: 4,
      overdue: false,
      assignedEmail: false,
    });
    const tia = await createUser(ctx, "tia@example.com");
    for (const u of [sam, tia]) {
      const m = await me(u.cookie);
      expect(m.notificationSettings).toMatchObject({
        dueSoonHours: 4,
        overdue: false,
        assignedEmail: false,
        due: true,
      });
      expect(m.notificationOverrides).toEqual({});
      expect(m.notificationTemplate.dueSoonHours).toBe(4);
    }
  });

  it("rejects unknown keys and null clears a key back to the built-in default", async () => {
    expect(
      (await patchTemplate(ctx.admin, { nonsense: true })).statusCode,
    ).toBe(400);
    await patchTemplate(ctx.admin, { due: false });
    const res = await patchTemplate(ctx.admin, { due: null });
    expect((res.json() as NotificationTemplateDTO).customised).toEqual({});
    expect((await me(sam.cookie)).notificationSettings.due).toBe(true);
  });
});

describe("a user's overrides", () => {
  it("beat the template, are marked, and survive template edits", async () => {
    await patchTemplate(ctx.admin, { dueSoonHours: 4, due: false });
    const res = await patchMe(sam.cookie, {
      notificationSettings: { due: true, dueSoonEmail: false },
    });
    const m = res.json() as MeDTO;
    expect(m.notificationOverrides).toEqual({ due: true, dueSoonEmail: false });
    expect(m.notificationSettings).toMatchObject({
      due: true,
      dueSoonEmail: false,
      dueSoonHours: 4,
    });
    await patchTemplate(ctx.admin, {
      due: false,
      dueSoonEmail: true,
      dueSoonHours: 8,
    });
    const after = await me(sam.cookie);
    expect(after.notificationOverrides).toEqual({
      due: true,
      dueSoonEmail: false,
    });
    expect(after.notificationSettings).toMatchObject({
      due: true,
      dueSoonEmail: false,
      dueSoonHours: 8,
    });
    // Only the changed keys are stored.
    const [row] = await ctx.db<
      { notification_settings: object }[]
    >`SELECT notification_settings FROM users WHERE id = ${sam.id}`;
    expect(row!.notification_settings).toEqual({
      due: true,
      dueSoonEmail: false,
    });
  });

  it("reset per setting (null) and for the whole section restores the template", async () => {
    await patchTemplate(ctx.admin, { overdue: false });
    await patchMe(sam.cookie, {
      notificationSettings: { overdue: true, assigned: false, due: false },
      emailNotifications: false,
    });
    const one = (
      await patchMe(sam.cookie, { notificationSettings: { overdue: null } })
    ).json() as MeDTO;
    expect(one.notificationOverrides).toEqual({ assigned: false, due: false });
    expect(one.notificationSettings.overdue).toBe(false);
    const all = (
      await patchMe(sam.cookie, { resetNotificationSettings: true })
    ).json() as MeDTO;
    expect(all.notificationOverrides).toEqual({});
    expect(all.emailNotifications).toBe(true);
    expect(all.notificationSettings).toEqual(all.notificationTemplate);
  });

  it("are resolved by one resolver over the template", async () => {
    await patchTemplate(ctx.admin, { assigned: false });
    await patchMe(sam.cookie, { notificationSettings: { subscribed: false } });
    const [row] = await ctx.db<
      { id: number; notification_settings: unknown }[]
    >`SELECT id, notification_settings FROM users WHERE id = ${sam.id}`;
    const settings = effectiveSettings(row!, await loadTemplate(ctx.db));
    expect(settings).toMatchObject({
      assigned: false,
      subscribed: false,
      due: true,
    });
  });
});

describe("delivery", () => {
  let pid: number;
  beforeEach(async () => {
    pid = await createProject(
      ctx,
      ctx.admin,
      "Alpha",
      "2030-01-07",
      "2030-03-29",
    );
  });
  const raise = () =>
    transaction(ctx.db, (tx) =>
      notify(tx, [sam.id], {
        type: "project_started",
        entityType: "project",
        entityId: pid,
        payload: { projectId: pid, projectName: "Alpha" },
      }),
    );

  it("follows the template when the user has no override, and the override when they have one", async () => {
    await patchTemplate(ctx.admin, { projectStarted: false });
    await raise();
    expect(await inbox(sam)).toHaveLength(0);
    await patchMe(sam.cookie, {
      notificationSettings: { projectStarted: true },
    });
    await raise();
    expect(await inbox(sam)).toHaveLength(1);
    await patchMe(sam.cookie, { resetNotificationSettings: true });
    await raise();
    expect(await inbox(sam)).toHaveLength(1);
  });

  it("uses the template's lead times for users who have not set their own", async () => {
    const { runReminderCheck } = await import("../src/services/reminderJob.js");
    const phaseId = await createPhase(
      ctx,
      ctx.admin,
      pid,
      "Build",
      "2030-01-07",
      "2030-03-29",
    );
    const created = await as(ctx, ctx.admin, {
      method: "POST",
      url: `/api/projects/${pid}/tasks`,
      payload: { phaseId, title: "Soon", ownerId: (await me(ctx.admin)).id },
    });
    expect(created.statusCode).toBe(201);
    await ctx.db`UPDATE tasks SET reminder_at = '2030-02-01T12:00' WHERE id = ${(created.json() as { task: { id: number } }).task.id}`;
    const at = (iso: string) => new Date(iso);
    // 30 hours before: outside the built-in 24h lead.
    await runReminderCheck(ctx.db, at("2030-01-31T06:00:00Z"));
    expect(
      (await inbox({ cookie: ctx.admin, id: 0 })).filter(
        (n) => n.type === "task_due_soon",
      ),
    ).toHaveLength(0);
    await patchTemplate(ctx.admin, { dueSoonHours: 48 });
    await runReminderCheck(ctx.db, at("2030-01-31T06:00:00Z"));
    expect(
      (await inbox({ cookie: ctx.admin, id: 0 })).filter(
        (n) => n.type === "task_due_soon",
      ),
    ).toHaveLength(1);
  });
});

describe("live event", () => {
  // PGlite doesn't deliver LISTEN notifications; CI runs this on Postgres.
  it.skipIf(!realPostgres)(
    "carries the notification's text and link",
    async () => {
      const pid = await createProject(
        ctx,
        ctx.admin,
        "Alpha",
        "2030-01-07",
        "2030-03-29",
      );
      await ctx.app.listen({ port: 0, host: "127.0.0.1" });
      const { port } = ctx.app.server.address() as { port: number };
      const abort = new AbortController();
      const res = await fetch(
        `http://127.0.0.1:${port}/api/notifications/stream`,
        { headers: { cookie: sam.cookie }, signal: abort.signal },
      );
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      const next = async () => decoder.decode((await reader.read()).value);
      await next(); // retry
      const raise = () =>
        transaction(ctx.db, (tx) =>
          notify(tx, [sam.id], {
            type: "project_started",
            entityType: "project",
            entityId: pid,
            payload: { projectId: pid, projectName: "Alpha" },
          }),
        );
      await raise();
      const first = await next();
      expect(first).toContain("event: notification");
      const data = JSON.parse(/data: (.*)/.exec(first)![1]!) as Record<
        string,
        unknown
      >;
      expect(data).toMatchObject({
        type: "project_started",
        title: "“Alpha” has started",
        link: `/projects/${pid}`,
      });
      expect(typeof data.id).toBe("number");
      abort.abort();
    },
  );
});

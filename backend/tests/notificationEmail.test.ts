import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  NOTIFICATION_ROW_KEYS,
  NOTIFICATION_SETTING_DEFAULTS,
  NOTIFICATION_TYPE_ROW,
  notificationEmailKey,
  notificationType,
  type MeDTO,
  type NotificationListDTO,
  type NotificationType,
} from "@powerscape/shared";
import { dryRun, transaction } from "../src/db/postgres.js";
import { createMailService, recordingTransport } from "../src/services/mailService.js";
import { notificationMailSettled, notify, setNotificationMailer } from "../src/services/notificationService.js";
import { runReminderCheck } from "../src/services/reminderJob.js";
import { as, bootstrap, createPhase, createProject, createUser, setup, TEST_MAIL_SETTINGS, testApp, type TestContext } from "./helpers.js";
import { freshDatabase } from "./db.js";

/**
 * Phase 6.13: every notification can also go out by email, per row and channel, after the
 * raising transaction commits. The recording transport stands in for SMTP.
 */

let ctx: TestContext;
type U = { cookie: string; id: number };
let sam: U, tia: U;
let pid: number;

const me = async (cookie = ctx.admin) => (await as(ctx, cookie, { method: "GET", url: "/api/auth/me" })).json() as MeDTO;
const patchMe = (cookie: string, payload: object) => as(ctx, cookie, { method: "PATCH", url: "/api/auth/me", payload });
const inbox = async (user: U) =>
  ((await as(ctx, user.cookie, { method: "GET", url: "/api/notifications" })).json() as NotificationListDTO).notifications;
const sent = async () => {
  await notificationMailSettled();
  return ctx.mail.sent;
};
async function addSubscriber(userId: number) {
  const res = await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/subscribers`, payload: { userId, role: "notify" } });
  if (res.statusCode !== 201) throw new Error(res.body);
}
/** Raises one notification of `type` for `users`, in its own committed transaction. */
const raise = (type: NotificationType, users: number[]) =>
  transaction(ctx.db, (tx) =>
    notify(tx, users, { type, entityType: "project", entityId: pid, payload: { projectId: pid, projectName: "Alpha" } }),
  );

beforeEach(async () => {
  ctx = await setup();
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  sam = await createUser(ctx, "sam@example.com");
  tia = await createUser(ctx, "tia@example.com");
  ctx.mail.sent.length = 0; // the invitations
});
afterEach(async () => {
  await ctx.app.close();
});

describe("settings", () => {
  it("default to all on, master switch included, and tell the client mail is configured", async () => {
    const user = await me();
    expect(user.notificationSettings).toEqual(NOTIFICATION_SETTING_DEFAULTS);
    for (const row of NOTIFICATION_ROW_KEYS) {
      expect(user.notificationSettings[row]).toBe(true);
      expect(user.notificationSettings[notificationEmailKey(row)]).toBe(true);
    }
    expect(user.emailNotifications).toBe(true);
    expect(user.mailConfigured).toBe(true);
  });

  it("resolve missing keys to on, and save the master switch and each channel", async () => {
    // Stored by an older build: only the first rows, no email flags, no milestone rows.
    await ctx.db`UPDATE users SET notification_settings = '{"due": false, "dueSoonHours": 4}'::jsonb WHERE id = ${sam.id}`;
    const stored = (await me(sam.cookie)).notificationSettings;
    expect(stored).toMatchObject({ due: false, dueSoonHours: 4, dueEmail: true, projectStarted: true, projectStartedEmail: true });

    const res = await patchMe(sam.cookie, { emailNotifications: false, notificationSettings: { projectStartedEmail: false } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ emailNotifications: false, mailConfigured: true });
    const after = await me(sam.cookie);
    expect(after.emailNotifications).toBe(false);
    expect(after.notificationSettings).toMatchObject({ due: false, projectStarted: true, projectStartedEmail: false });
    expect((await patchMe(sam.cookie, { emailNotifications: "no" })).statusCode).toBe(400);
  });
});

describe("channels", () => {
  it("honour each row's In-app and Email switches independently, for every notification type", async () => {
    const types = notificationType.options.filter((t) => NOTIFICATION_TYPE_ROW[t] !== null);
    // Every type the app raises has a row (the SLA types are leftovers nothing raises).
    expect(types.length).toBe(notificationType.options.length - 2);
    for (const type of types) {
      const row = NOTIFICATION_TYPE_ROW[type]!;
      // Sam: in-app off, email on. Tia: in-app on, email off.
      await patchMe(sam.cookie, { notificationSettings: { [row]: false, [notificationEmailKey(row)]: true } });
      await patchMe(tia.cookie, { notificationSettings: { [row]: true, [notificationEmailKey(row)]: false } });
      ctx.mail.sent.length = 0;
      await ctx.db`DELETE FROM notifications`;
      expect(await raise(type, [sam.id, tia.id])).toBe(2);
      expect((await inbox(sam)).map((n) => n.type), type).toEqual([]);
      expect((await inbox(tia)).map((n) => n.type), type).toEqual([type]);
      expect((await sent()).map((m) => m.to), type).toEqual(["sam@example.com"]);
      // Both off for one of them: nothing on either channel.
      await patchMe(sam.cookie, { notificationSettings: { [notificationEmailKey(row)]: false } });
      ctx.mail.sent.length = 0;
      expect(await raise(type, [sam.id]), type).toBe(0);
      expect(await sent(), type).toEqual([]);
      // Reset for the next type.
      await patchMe(sam.cookie, { notificationSettings: { [row]: true, [notificationEmailKey(row)]: true } });
      await patchMe(tia.cookie, { notificationSettings: { [notificationEmailKey(row)]: true } });
    }
  });

  it("the master switch off sends no email and leaves in-app alone", async () => {
    await patchMe(sam.cookie, { emailNotifications: false });
    await raise("project_started", [sam.id, tia.id]);
    expect((await inbox(sam)).map((n) => n.type)).toEqual(["project_started"]);
    expect((await sent()).map((m) => m.to)).toEqual(["tia@example.com"]);
  });

  it("deactivated users get nothing", async () => {
    await as(ctx, ctx.admin, { method: "PATCH", url: `/api/users/${sam.id}`, payload: { isActive: false } });
    expect(await raise("project_started", [sam.id])).toBe(0);
    expect(await sent()).toEqual([]);
  });
});

describe("delivery", () => {
  it("sends one email per notification to exactly the in-app recipients, with the bell's title and link", async () => {
    await addSubscriber(sam.id);
    await addSubscriber(tia.id);
    // The admin (who starts it) is told nothing, on either channel.
    const adminId = (await me()).id;
    await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${pid}/subscribers`, payload: { userId: adminId, role: "notify" } });
    expect((await as(ctx, ctx.admin, { method: "PATCH", url: `/api/projects/${pid}`, payload: { status: "active" } })).statusCode).toBe(200);

    const mails = await sent();
    expect(mails.map((m) => m.to).sort()).toEqual(["sam@example.com", "tia@example.com"]);
    expect((await inbox(sam)).map((n) => n.type)).toEqual(["project_started"]);
    expect((await inbox(tia)).map((n) => n.type)).toEqual(["project_started"]);
    for (const mail of mails) {
      expect(mail.subject).toBe("“Alpha” has started");
      expect(mail.text).toContain(`http://localhost:8080/projects/${pid}`);
      expect(mail.html).toContain(`href="http://localhost:8080/projects/${pid}"`);
      // The footer leads to Settings > Notifications; no tracking pixels or redirects.
      expect(mail.text).toContain("http://localhost:8080/settings#notifications");
      expect(mail.html).toContain("http://localhost:8080/settings#notifications");
      expect(mail.html).not.toContain("<img");
    }
  });

  it("puts the detail line in the body and links a task to its page", async () => {
    const phaseId = await createPhase(ctx, ctx.admin, pid, "Build", "2030-01-07", "2030-01-31");
    const created = await as(ctx, ctx.admin, {
      method: "POST",
      url: `/api/projects/${pid}/tasks`,
      payload: { phaseId, title: "Wire it" },
    });
    const taskId = (created.json() as { task: { id: number } }).task.id;
    await ctx.db`UPDATE tasks SET reminder_at = '2030-01-10T12:00' WHERE id = ${taskId}`;
    await patchMe(ctx.admin, { notificationSettings: { dueSoonEmail: false } });
    ctx.mail.sent.length = 0;
    const result = await runReminderCheck(ctx.db, new Date("2030-01-10T12:00:00.000Z"));
    expect(result.notified).toEqual([taskId]);
    const [mail, ...rest] = await sent();
    expect(rest).toEqual([]);
    expect(mail!.to).toBe("admin@example.com");
    expect(mail!.subject).toBe("“Wire it” is due");
    expect(mail!.text).toContain("Alpha · 10 Jan, 12:00");
    expect(mail!.text).toContain(`http://localhost:8080/projects/${pid}/tasks/${taskId}`);
  });

  it("logs a failed send and keeps the in-app notification", async () => {
    const failures: unknown[] = [];
    const transport = recordingTransport();
    transport.failNext = true;
    const restore = setNotificationMailer({
      mail: createMailService({ mail: TEST_MAIL_SETTINGS }, transport),
      publicUrl: "http://localhost:8080",
      onFailure: (details) => failures.push(details),
    });
    try {
      expect(await raise("project_started", [sam.id])).toBe(1);
      await notificationMailSettled();
      expect(transport.sent).toEqual([]);
      expect(failures).toEqual([{ type: "project_started", userId: sam.id, error: "the mail server refused the message" }]);
      expect((await inbox(sam)).map((n) => n.type)).toEqual(["project_started"]);
    } finally {
      restore();
    }
  });

  it("a rolled-back action sends nothing", async () => {
    await expect(
      transaction(ctx.db, async (tx) => {
        await notify(tx, [sam.id], { type: "project_started", entityType: "project", entityId: pid, payload: {} });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    // A savepoint that rolls back inside a transaction that commits drops its own emails only.
    await transaction(ctx.db, async (tx) => {
      await notify(tx, [tia.id], { type: "project_started", entityType: "project", entityId: pid, payload: {} });
      await transaction(tx, async (step) => {
        await notify(step, [sam.id], { type: "project_completed", entityType: "project", entityId: pid, payload: {} });
        throw new Error("inner");
      }).catch(() => {});
    });
    // A preview never notifies.
    await dryRun(ctx.db, (tx) => notify(tx, [sam.id], { type: "project_started", entityType: "project", entityId: pid, payload: {} }));
    expect((await sent()).map((m) => [m.to, m.subject])).toEqual([["tia@example.com", "A project has started"]]);
    expect(await inbox(sam)).toEqual([]);
  });

  it("emails nothing until the transaction commits", async () => {
    let inside: number | null = null;
    await transaction(ctx.db, async (tx) => {
      await notify(tx, [sam.id], { type: "project_started", entityType: "project", entityId: pid, payload: {} });
      await notificationMailSettled();
      inside = ctx.mail.sent.length;
    });
    expect(inside).toBe(0);
    expect(await sent()).toHaveLength(1);
  });
});

describe("without mail", () => {
  it("sends nothing and tells the client mail isn't configured", async () => {
    await ctx.app.close();
    const db = await freshDatabase();
    const test = await testApp(db, { mail: null });
    ctx = await bootstrap(test, db);
    pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
    sam = await createUser(ctx, "sam@example.com");
    expect((await me()).mailConfigured).toBe(false);
    expect((await ctx.app.inject({ method: "GET", url: "/api/config" })).json()).toMatchObject({ mailEnabled: false });
    expect(await raise("project_started", [sam.id])).toBe(1);
    expect(await sent()).toEqual([]);
    expect((await inbox(sam)).map((n) => n.type)).toEqual(["project_started"]);
  });
});

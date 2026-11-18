import { describe, expect, it } from "vitest";
import { notificationPath, notificationTarget } from "./notifications.js";
import {
  NOTIFICATION_ROW_KEYS,
  NOTIFICATION_SETTING_DEFAULTS,
  NOTIFICATION_TYPE_ROW,
  applyNotificationEdit,
  notificationEmailKey,
  notificationSettingsPatchSchema,
  notificationType,
  resolveNotificationSettings,
} from "./schemas.js";

describe("notification settings", () => {
  it("default every In-app and Email switch on", () => {
    for (const row of NOTIFICATION_ROW_KEYS) {
      expect(NOTIFICATION_SETTING_DEFAULTS[row]).toBe(true);
      expect(NOTIFICATION_SETTING_DEFAULTS[notificationEmailKey(row)]).toBe(
        true,
      );
    }
    expect(resolveNotificationSettings({})).toEqual(
      NOTIFICATION_SETTING_DEFAULTS,
    );
    expect(resolveNotificationSettings(null)).toEqual(
      NOTIFICATION_SETTING_DEFAULTS,
    );
  });

  it("resolve missing keys to on and keep the stored ones, even beside a bad key", () => {
    const resolved = resolveNotificationSettings({
      due: false,
      overdueEmail: false,
      dueSoonHours: 4,
      stale: 1,
      assigned: "yes",
    });
    expect(resolved).toEqual({
      ...NOTIFICATION_SETTING_DEFAULTS,
      due: false,
      overdueEmail: false,
      dueSoonHours: 4,
    });
  });

  it("layer a user's overrides over a template, and apply edits where null clears a key", () => {
    const template = resolveNotificationSettings({
      due: false,
      dueSoonHours: 4,
    });
    expect(resolveNotificationSettings({ dueEmail: false }, template)).toEqual({
      ...template,
      dueEmail: false,
    });
    expect(
      applyNotificationEdit(
        { due: true, bogus: 1 },
        { due: null, assigned: false },
      ),
    ).toEqual({ assigned: false });
  });

  it("accept a change to any switch, and nothing unknown", () => {
    expect(
      notificationSettingsPatchSchema.safeParse({
        projectDelayedEmail: false,
        scheduleConflict: false,
      }).success,
    ).toBe(true);
    expect(
      notificationSettingsPatchSchema.safeParse({ projectPaused: false })
        .success,
    ).toBe(false);
    expect(
      notificationSettingsPatchSchema.safeParse({ phaseUnblockedEmails: false })
        .success,
    ).toBe(false);
  });

  it("map every notification type to a row, apart from the ones nobody can switch off", () => {
    const alwaysOn = ["task_sla_at_risk", "task_sla_breached", "workspace_member_added", "global_admin_transferred"];
    for (const type of notificationType.options) {
      if (alwaysOn.includes(type)) expect(NOTIFICATION_TYPE_ROW[type]).toBeNull();
      else expect(NOTIFICATION_ROW_KEYS).toContain(NOTIFICATION_TYPE_ROW[type]);
    }
    expect(NOTIFICATION_TYPE_ROW.phase_overdue).toBe("overdue");
  });
});

describe("notification links", () => {
  const path = (entityType: string, entityId: number, payload: unknown) => {
    const target = notificationTarget({ entityType, entityId, payload });
    return target && notificationPath(target);
  };

  it("open the same place the bell does", () => {
    expect(path("project", 4, { projectId: 4 })).toBe("/projects/4");
    expect(path("phase", 9, { projectId: 4, phaseId: 9 })).toBe("/projects/4");
    expect(path("task", 7, { projectId: 4, taskId: 7 })).toBe(
      "/projects/4/tasks/7",
    );
    expect(path("task", 7, { projectId: 4, taskId: 7, isPersonal: true })).toBe(
      "/board?task=7",
    );
    expect(path("task", 7, { projectId: 4, taskId: 7, isBacklog: true })).toBe(
      "/backlog?task=7",
    );
    expect(path("task", 7, {})).toBeNull();
  });
});

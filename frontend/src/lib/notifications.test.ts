import type { NotificationDTO } from "@powerscape/shared";
import { describe, expect, it } from "vitest";
import { badgeText, bellLabel, notificationTarget, notificationText, relativeTime, shortDay } from "./notifications";

function n(type: string, payload: unknown, entityType = "project", entityId = 1): NotificationDTO {
  return {
    id: 1,
    userId: 1,
    type: type as NotificationDTO["type"],
    entityType,
    entityId,
    payload,
    workspaceId: null,
    workspaceName: null,
    readAt: null,
    createdAt: "2026-10-29T10:00:00.000Z",
  };
}

describe("notification text", () => {
  it("project milestones name the project", () => {
    expect(notificationText(n("project_started", { projectId: 4, projectName: "Apollo" })).title).toBe("“Apollo” has started");
    expect(notificationText(n("project_completed", { projectId: 4, projectName: "Apollo" }))).toMatchObject({
      title: "“Apollo” is complete",
      tone: "success",
    });
  });

  it("a delay says the new end and what caused it", () => {
    const text = notificationText(
      n("project_delayed", {
        projectId: 4,
        projectName: "Apollo",
        oldStart: "2026-11-02",
        oldEnd: "2026-11-27",
        newStart: "2026-11-09",
        newEnd: "2026-12-04",
        causeProjectId: 2,
        causeProjectName: "Gemini",
      }),
    );
    expect(text.title).toBe("“Apollo” was pushed back");
    expect(text.detail).toMatch(/^Now ends .*4.* \(was .*27.*\), because “Gemini” moved$/);
    expect(text.tone).toBe("warning");
  });

  it("an unblocked phase is ready to start", () => {
    const text = notificationText(
      n("phase_unblocked", { projectId: 4, projectName: "Apollo", phaseId: 9, phaseName: "Build", batchId: "x" }, "phase", 9),
    );
    expect(text).toEqual({ title: "“Build” is ready to start", detail: "Apollo", tone: "success" });
  });

  it("reminder and delegated notices name the task and project", () => {
    const payload = { projectId: 4, projectName: "Apollo", taskId: 7, taskTitle: "Wireframes", reminderAt: "2026-11-03T09:00" };
    const reminder = notificationText(n("task_reminder", payload, "task", 7));
    expect(reminder).toMatchObject({ title: "“Wireframes” is due", detail: "Apollo · 3 Nov, 09:00", tone: "warning" });
    expect(notificationText(n("task_delegated", payload, "task", 7)).title).toBe("“Wireframes” was delegated to you");
    expect(notificationTarget(n("task_reminder", payload, "task", 7))).toEqual({ projectId: 4, taskId: 7 });
  });

  it("almost-due, overdue and subscribed notices name the task and link to it", () => {
    const payload = { projectId: 4, projectName: "Apollo", taskId: 7, taskTitle: "Wireframes", reminderAt: "2026-11-03T09:00" };
    expect(notificationText(n("task_due_soon", payload, "task", 7))).toMatchObject({
      title: "“Wireframes” is almost due",
      detail: "Apollo · Due 3 Nov, 09:00",
      tone: "info",
    });
    expect(notificationText(n("task_overdue", payload, "task", 7))).toMatchObject({
      title: "“Wireframes” is overdue",
      detail: "Apollo · Was due 3 Nov, 09:00",
      tone: "danger",
    });
    expect(notificationText(n("task_subscribed", payload, "task", 7)).title).toBe("You were subscribed to “Wireframes”");
    for (const type of ["task_due_soon", "task_overdue", "task_subscribed"] as const) {
      expect(notificationTarget(n(type, payload, "task", 7))).toEqual({ projectId: 4, taskId: 7 });
    }
  });

  it("a phase overdue notice names the phase and its end date and opens the project at that phase", () => {
    const payload = { projectId: 4, projectName: "Apollo", phaseId: 9, phaseName: "Build", endDate: "2026-11-03" };
    expect(notificationText(n("phase_overdue", payload, "phase", 9))).toMatchObject({
      title: "“Build” is overdue",
      detail: `Apollo · Was due to end ${shortDay("2026-11-03")}`,
      tone: "danger",
    });
    expect(notificationTarget(n("phase_overdue", payload, "phase", 9))).toEqual({ projectId: 4, phaseId: 9 });
  });

  it("a reminder on a personal-board task opens the board", () => {
    const payload = { projectId: 4, taskId: 7, taskTitle: "Buy milk", isPersonal: true };
    expect(notificationTarget(n("task_reminder", payload, "task", 7))).toEqual({ projectId: 4, taskId: 7, personal: true });
  });

  it("old SLA notices stay readable: they name the task, project and due date", () => {
    const payload = { projectId: 4, projectName: "Apollo", taskId: 7, taskTitle: "Wireframes", quadrant: "do", slaDueDate: "2026-11-03" };
    expect(notificationText(n("task_sla_at_risk", payload, "task", 7)).title).toBe("“Wireframes” is at risk of missing its SLA");
    const breached = notificationText(n("task_sla_breached", payload, "task", 7));
    expect(breached.tone).toBe("danger");
    expect(breached.detail).toMatch(/^Apollo · SLA was due /);
  });

  it("survives missing or malformed payloads", () => {
    expect(notificationText(n("project_started", null)).title).toBe("A project has started");
    expect(notificationText(n("task_sla_breached", { taskTitle: 42 })).title).toBe("A task breached its SLA");
    expect(notificationText(n("project_delayed", "oops")).detail).toBeNull();
  });

  it("renders types it doesn't know yet", () => {
    expect(notificationText(n("project_schedule_conflict", { projectName: "Apollo" }))).toEqual({
      title: "Project schedule conflict",
      detail: "Apollo",
      tone: "info",
    });
    expect(notificationText(n("something_new", undefined)).title).toBe("Something new");
  });

  it("user text is returned as plain strings (rendered as text, never markup)", () => {
    const text = notificationText(n("project_started", { projectName: "<img src=x onerror=alert(1)>" }));
    expect(text.title).toBe("“<img src=x onerror=alert(1)>” has started");
  });
});

describe("notification target", () => {
  it("goes to the task, the phase or the project", () => {
    expect(notificationTarget(n("task_sla_at_risk", { projectId: 4, taskId: 7 }, "task", 7))).toEqual({ projectId: 4, taskId: 7 });
    expect(notificationTarget(n("phase_unblocked", { projectId: 4, phaseId: 9 }, "phase", 9))).toEqual({ projectId: 4, phaseId: 9 });
    expect(notificationTarget(n("project_started", { projectId: 4 }))).toEqual({ projectId: 4 });
  });

  it("falls back to the entity for projects and gives up without a project", () => {
    expect(notificationTarget(n("project_started", {}, "project", 5))).toEqual({ projectId: 5 });
    expect(notificationTarget(n("task_sla_at_risk", {}, "task", 7))).toBeNull();
  });
});

describe("bell helpers", () => {
  it("formats relative times", () => {
    const now = Date.parse("2026-10-29T12:00:00.000Z");
    expect(relativeTime("2026-10-29T11:59:30.000Z", now)).toBe("just now");
    expect(relativeTime("2026-10-29T11:55:00.000Z", now)).toBe("5 min ago");
    expect(relativeTime("2026-10-29T09:00:00.000Z", now)).toBe("3 h ago");
    expect(relativeTime("2026-10-27T12:00:00.000Z", now)).toBe("2 d ago");
    expect(relativeTime("not a date", now)).toBe("");
  });

  it("labels and caps the unread count", () => {
    expect(bellLabel(0)).toBe("Notifications");
    expect(bellLabel(3)).toBe("Notifications, 3 unread");
    expect(badgeText(0)).toBeNull();
    expect(badgeText(7)).toBe("7");
    expect(badgeText(150)).toBe("99+");
  });
});

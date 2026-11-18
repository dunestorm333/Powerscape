// @vitest-environment jsdom
/* A notification from another workspace names that workspace; one from the current workspace doesn't. */
import type { NotificationDTO } from "@powerscape/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { NotificationItem } from "./NotificationItem";

afterEach(cleanup);

const notification: NotificationDTO = {
  id: 1,
  userId: 1,
  type: "task_delegated",
  entityType: "task",
  entityId: 5,
  payload: { projectId: 2, taskId: 5, taskTitle: "Write copy", projectName: "Website" },
  workspaceId: 3,
  workspaceName: "Marketing with a very long workspace name indeed",
  readAt: null,
  createdAt: "2026-11-18T10:00:00.000Z",
};

describe("NotificationItem", () => {
  it("labels a notification from another workspace with the workspace, truncated", () => {
    render(
      <ul>
        <NotificationItem notification={notification} now={Date.now()} onActivate={() => undefined} workspaceLabel={notification.workspaceName} />
      </ul>,
    );
    const label = screen.getByText(`In ${notification.workspaceName}`);
    expect(label.className).toContain("truncate");
    expect(label.getAttribute("title")).toBe(`In ${notification.workspaceName}`);
  });

  it("shows no workspace for one from the current workspace", () => {
    const { container } = render(
      <ul>
        <NotificationItem notification={notification} now={Date.now()} onActivate={() => undefined} />
      </ul>,
    );
    expect(container.querySelector("[data-notification-workspace]")).toBeNull();
  });
});

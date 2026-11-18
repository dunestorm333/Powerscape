// @vitest-environment jsdom
/*
 * The go-to shortcuts are listed for the people who can use them: Settings (the `g` `s` chord) is
 * an admin page, so it is missing from the help dialog and the go-mode hint, and from the hint's
 * aria-label, for members.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { meQuery } from "../../queries/useAuth";
import { useUiStore } from "../../stores/uiStore";
import { KeyboardShortcuts } from "./KeyboardShortcuts";

const me = (systemRole: MeDTO["systemRole"]): MeDTO => ({
  id: 1,
  email: "me@example.com",
  displayName: "Me",
  systemRole,
  isActive: true,
  avatarUrl: null,
  themePreference: "dark",
  accentColor: "#6366f1",
  hasPassword: true,
  currentWorkspaceId: 1,
  notificationSettings: { ...NOTIFICATION_SETTING_DEFAULTS },
  notificationOverrides: {},
  notificationTemplate: { ...NOTIFICATION_SETTING_DEFAULTS },
  pendingEmailChange: null,
  mailConfigured: true,
});

async function show(role: MeDTO["systemRole"]) {
  const qc = new QueryClient();
  qc.setQueryData(meQuery.queryKey, me(role));
  const router = createRouter({
    routeTree: createRootRoute({ component: KeyboardShortcuts }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("status", {}).catch(() => undefined);
}

afterEach(() => {
  cleanup();
  act(() => useUiStore.getState().setGoMode(false));
});

describe("go-to shortcuts by role", () => {
  it("lists Settings in the help dialog and go-mode hint for admins", async () => {
    await show("global_admin");
    fireEvent.keyDown(document, { key: "?" });
    expect(await screen.findByText("Settings")).toBeTruthy();
    cleanup();
    await show("global_admin");
    fireEvent.keyDown(document, { key: "g" });
    const hint = await screen.findByRole("status");
    expect(hint.getAttribute("aria-label")).toContain("s for Settings");
    expect(hint.textContent).toContain("Settings");
  });

  it("leaves Settings out of both for members", async () => {
    await show("member");
    fireEvent.keyDown(document, { key: "?" });
    expect(await screen.findByText("Archived")).toBeTruthy();
    expect(screen.queryByText("Settings")).toBeNull();
    cleanup();
    await show("member");
    fireEvent.keyDown(document, { key: "g" });
    const hint = await screen.findByRole("status");
    expect(hint.getAttribute("aria-label")).toBe("Go mode: press r for Roadmap, b for Board, l for Shared Backlog, t for Team, a for Archived");
    expect(hint.textContent).not.toContain("Settings");
  });
});

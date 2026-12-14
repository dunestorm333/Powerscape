// @vitest-environment jsdom
/*
 * The go-to shortcuts are listed for everyone: Settings (the `g` `s` chord) is in the help dialog,
 * the go-mode hint and the hint's aria-label for admins and members alike, since every user has
 * its Tags tab.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { meQuery } from "../../queries/useAuth";
import { workspaceKeys } from "../../queries/useWorkspaces";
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
  backgroundUrl: null,
  backgroundEnabled: true,
  mailConfigured: true,
  experimentalFeatures: false,
});

async function show(role: MeDTO["systemRole"], workspaceRole: "member" | "admin" = "member") {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(meQuery.queryKey, me(role));
  qc.setQueryData(workspaceKeys.list(), [{ id: 1, name: "Default", myRole: workspaceRole }]);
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

describe("go-to shortcuts for every role", () => {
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

  it("lists Settings for an admin of the current workspace", async () => {
    await show("member", "admin");
    fireEvent.keyDown(document, { key: "g" });
    const hint = await screen.findByRole("status");
    expect(hint.getAttribute("aria-label")).toContain("s for Settings");
  });

  it("lists Settings in both for members, who have its Tags tab", async () => {
    await show("member");
    fireEvent.keyDown(document, { key: "?" });
    expect(await screen.findByText("Settings")).toBeTruthy();
    cleanup();
    await show("member");
    fireEvent.keyDown(document, { key: "g" });
    const hint = await screen.findByRole("status");
    expect(hint.getAttribute("aria-label")).toBe(
      "Go mode: press r for Roadmap, p for Personal Board, t for Team Board, l for Backlog, m for Team, a for Archived, s for Settings",
    );
  });
});

describe("go to Home", () => {
  async function showWith(experimentalFeatures: boolean) {
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    qc.setQueryData(meQuery.queryKey, { ...me("member"), experimentalFeatures } as MeDTO);
    qc.setQueryData(workspaceKeys.list(), [{ id: 1, name: "Default", myRole: "member" }]);
    const router = createRouter({
      routeTree: createRootRoute({ component: KeyboardShortcuts }),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    render(
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await act(() => router.load());
    return router;
  }

  it("opens Home on g then d and lists it first for users who opted in to experimental features", async () => {
    const router = await showWith(true);
    fireEvent.keyDown(document, { key: "g" });
    const hint = await screen.findByRole("status");
    expect(hint.getAttribute("aria-label")).toMatch(/^Go mode: press d for Home, /);
    fireEvent.keyDown(document, { key: "d" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/dashboard"));
  });

  it("leaves Home out and ignores g then d without the opt-in", async () => {
    const router = await showWith(false);
    fireEvent.keyDown(document, { key: "g" });
    const hint = await screen.findByRole("status");
    expect(hint.getAttribute("aria-label")).not.toContain("Home");
    fireEvent.keyDown(document, { key: "d" });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(router.state.location.pathname).toBe("/");
  });
});

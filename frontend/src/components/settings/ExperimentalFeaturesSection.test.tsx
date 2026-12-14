// @vitest-environment jsdom
/*
 * Profile > Experimental features: with nothing experimental to try the switch is off and disabled,
 * whatever the account has saved; with a feature listed it shows the saved setting and saves a change.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { meQuery } from "../../queries/useAuth";
import { ExperimentalFeaturesSection } from "./ProfilePage";

const base: MeDTO = {
  id: 1,
  email: "me@example.com",
  displayName: "Me",
  systemRole: "member",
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
  experimentalFeatures: true,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function show(features?: { name: string; description: string }[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, base);
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <ExperimentalFeaturesSection features={features} /> }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { level: 2 });
  return screen.getByRole("switch", { name: "Enable experimental features" }) as HTMLInputElement;
}

describe("Profile > Experimental features", () => {
  it("is off and disabled while there is nothing experimental, keeping the saved setting", async () => {
    const updateMe = vi.spyOn(endpoints, "updateMe");
    const toggle = await show([]);
    expect(toggle.disabled).toBe(true);
    expect(toggle.checked).toBe(false);
    expect(screen.getByText("There are no experimental features to try right now.")).toBeTruthy();
    fireEvent.click(toggle);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("offers the Home dashboard by default", async () => {
    const toggle = await show();
    expect(toggle.disabled).toBe(false);
    expect(screen.getByText("Home dashboard")).toBeTruthy();
  });

  it("lists the features and saves the switch when there are some", async () => {
    const updateMe = vi.spyOn(endpoints, "updateMe").mockResolvedValue({ ...base, experimentalFeatures: false });
    const toggle = await show([{ name: "Something new", description: "try it" }]);
    expect(toggle.disabled).toBe(false);
    expect(toggle.checked).toBe(true);
    expect(screen.getByText("Something new")).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ experimentalFeatures: false }));
  });
});

// @vitest-environment jsdom
/*
 * Phase 6.13: Settings > Notifications shows an In-app and an Email switch per row, under Tasks
 * and Projects, and the Profile page holds the master "Email notifications" switch. Both save to
 * the account, and the Email column greys out when the master switch is off or the workspace has
 * no mail. The API is the real `endpoints` object with `updateMe` spied.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type ProfileUpdateInput } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { endpoints } from "../../api/endpoints";
import { meQuery } from "../../queries/useAuth";
import { EmailNotificationsSection } from "./ProfilePage";
import { NotificationsSection } from "./SettingsPage";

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
  notificationSettings: { ...NOTIFICATION_SETTING_DEFAULTS },
  emailNotifications: true,
  mailConfigured: true,
};

let updateMe: MockInstance<typeof endpoints.updateMe>;

beforeEach(() => {
  // The server's copy of the account: each save merges into it, like PATCH /api/auth/me.
  let saved = base;
  updateMe = vi.spyOn(endpoints, "updateMe").mockImplementation(async (input: ProfileUpdateInput) => {
    saved = {
      ...saved,
      ...(input.emailNotifications === undefined ? {} : { emailNotifications: input.emailNotifications }),
      notificationSettings: { ...saved.notificationSettings, ...input.notificationSettings },
    };
    return saved;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function show(ui: () => ReactNode, me: Partial<MeDTO> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, { ...base, ...me });
  const router = createRouter({
    routeTree: createRootRoute({ component: ui }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { level: 2 });
}

const ROWS = [
  "Almost due",
  "Due",
  "Overdue",
  "Assigned to me",
  "Subscribed to a task",
  "Mentioned in a comment",
  "Project started",
  "Project completed",
  "Project delayed",
  "Phase can start",
  "Schedule conflict",
];

describe("Settings > Notifications", () => {
  it("shows an In-app and an Email switch for every row, Tasks then Projects, all on by default", async () => {
    await show(NotificationsSection);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Tasks", "Projects"]);
    const switches = screen.getAllByRole("switch");
    expect(switches.map((s) => s.getAttribute("aria-label") ?? s.closest("label")!.textContent)).toEqual(
      ROWS.flatMap((row) => [`${row} — in-app`, `${row} — email`]),
    );
    for (const s of switches) {
      expect((s as HTMLInputElement).checked).toBe(true);
      expect((s as HTMLInputElement).disabled).toBe(false);
    }
  });

  it("saves each channel on its own", async () => {
    await show(NotificationsSection);
    fireEvent.click(screen.getByRole("switch", { name: "Overdue — email" }));
    await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ notificationSettings: { overdueEmail: false } }));
    fireEvent.click(screen.getByRole("switch", { name: "Project started — in-app" }));
    await waitFor(() => expect(updateMe).toHaveBeenLastCalledWith({ notificationSettings: { projectStarted: false } }));
    await waitFor(() => expect((screen.getByRole("switch", { name: "Overdue — email" }) as HTMLInputElement).checked).toBe(false));
    expect((screen.getByRole("switch", { name: "Overdue — in-app" }) as HTMLInputElement).checked).toBe(true);
  });

  it("greys out the Email column, with a link to the profile, when the master switch is off", async () => {
    await show(NotificationsSection, { emailNotifications: false });
    expect(screen.getByText(/Email is off in your profile/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /profile/i }).getAttribute("href")).toBe("/profile");
    for (const row of ROWS) {
      expect((screen.getByRole("switch", { name: `${row} — email` }) as HTMLInputElement).disabled).toBe(true);
      expect((screen.getByRole("switch", { name: `${row} — in-app` }) as HTMLInputElement).disabled).toBe(false);
    }
  });

  it("disables the Email column when the workspace has no mail", async () => {
    await show(NotificationsSection, { mailConfigured: false });
    expect(screen.getByText("Email isn't set up for this workspace.")).toBeTruthy();
    expect((screen.getByRole("switch", { name: "Due — email" }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("switch", { name: "Due — in-app" }) as HTMLInputElement).disabled).toBe(false);
  });
});

describe("Profile > Email notifications", () => {
  it("renders on by default and saves the master switch", async () => {
    await show(EmailNotificationsSection);
    const master = screen.getByRole("switch", { name: "Email notifications" }) as HTMLInputElement;
    expect(master.checked).toBe(true);
    expect(within(master.closest("section")!).getByRole("link", { name: /Settings > Notifications/ }).getAttribute("href")).toBe(
      "/settings#notifications",
    );
    fireEvent.click(master);
    await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ emailNotifications: false }));
    await waitFor(() => expect(master.checked).toBe(false));
  });

  it("is disabled when the workspace has no mail", async () => {
    await show(EmailNotificationsSection, { mailConfigured: false });
    expect((screen.getByRole("switch", { name: "Email notifications" }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Email isn't set up for this workspace.")).toBeTruthy();
  });
});

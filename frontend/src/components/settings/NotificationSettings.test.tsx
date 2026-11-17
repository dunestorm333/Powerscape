// @vitest-environment jsdom
/*
 * The shared notification preferences list: an In-app, Email and Browser switch per row, under
 * Tasks and Projects. On the Profile page (user mode) it shows the template's values until a
 * setting is changed, marks changed ones and resets them; in Settings (template mode) it edits
 * the workspace template. The Profile page also holds the master "Email notifications" switch.
 * The API is the real `endpoints` object with the calls spied.
 */
import {
  NOTIFICATION_SETTING_DEFAULTS,
  resolveNotificationSettings,
  type MeDTO,
  type NotificationSettingsEdit,
  type NotificationTemplateDTO,
  type ProfileUpdateInput,
} from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { endpoints } from "../../api/endpoints";
import { applyProfileUpdate, meQuery } from "../../queries/useAuth";
import { EmailNotificationsSection } from "./ProfilePage";
import { NotificationPreferences } from "./NotificationPreferences";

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
  notificationOverrides: {},
  notificationTemplate: { ...NOTIFICATION_SETTING_DEFAULTS },
  pendingEmailChange: null,
  emailNotifications: true,
  mailConfigured: true,
};

let updateMe: MockInstance<typeof endpoints.updateMe>;
let updateTemplate: MockInstance<typeof endpoints.updateNotificationTemplate>;
let permission: NotificationPermission;
let requestPermission: ReturnType<typeof vi.fn>;

beforeEach(() => {
  // The server's copy of the account: each save merges into it, like PATCH /api/auth/me.
  let saved = base;
  updateMe = vi.spyOn(endpoints, "updateMe").mockImplementation(async (input: ProfileUpdateInput) => {
    saved = applyProfileUpdate(saved, input);
    return saved;
  });
  let template: NotificationTemplateDTO = { settings: { ...NOTIFICATION_SETTING_DEFAULTS }, customised: {} };
  vi.spyOn(endpoints, "notificationTemplate").mockImplementation(async () => template);
  updateTemplate = vi.spyOn(endpoints, "updateNotificationTemplate").mockImplementation(async (edit: NotificationSettingsEdit) => {
    const customised: Record<string, unknown> = { ...template.customised };
    for (const [k, v] of Object.entries(edit)) {
      if (v === null) delete customised[k];
      else if (v !== undefined) customised[k] = v;
    }
    template = { settings: resolveNotificationSettings(customised), customised } as NotificationTemplateDTO;
    return template;
  });
  permission = "default";
  requestPermission = vi.fn(async () => (permission = "granted"));
  vi.stubGlobal("Notification", {
    get permission() {
      return permission;
    },
    requestPermission,
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

const User = () => <NotificationPreferences mode="user" />;
const Template = () => <NotificationPreferences mode="template" />;
const sw = (name: string) => screen.getByRole("switch", { name }) as HTMLInputElement;

describe("Profile > Notifications (user mode)", () => {
  it("shows an In-app, Email and Browser switch for every row, Tasks then Projects, all on by default", async () => {
    await show(User, { systemRole: "member" });
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Tasks", "Projects"]);
    const switches = screen.getAllByRole("switch");
    expect(switches.map((s) => s.getAttribute("aria-label") ?? s.closest("label")!.textContent)).toEqual(
      ROWS.flatMap((row) => [`${row} — in-app`, `${row} — email`, `${row} — browser`]),
    );
    for (const s of switches) {
      expect((s as HTMLInputElement).checked).toBe(true);
      expect((s as HTMLInputElement).disabled).toBe(false);
    }
  });

  it("shows the template's value until changed, without marking it", async () => {
    await show(User, {
      notificationSettings: { ...NOTIFICATION_SETTING_DEFAULTS, dueEmail: false },
      notificationTemplate: { ...NOTIFICATION_SETTING_DEFAULTS, dueEmail: false },
    });
    expect(sw("Due — email").checked).toBe(false);
    expect(document.querySelector("[data-changed]")).toBeNull();
    expect((screen.getByRole("button", { name: "Reset all to default" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("saves each channel on its own as an override, marks it, and resets it", async () => {
    await show(User);
    fireEvent.click(sw("Overdue — email"));
    await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ notificationSettings: { overdueEmail: false } }));
    fireEvent.click(sw("Project started — in-app"));
    await waitFor(() => expect(updateMe).toHaveBeenLastCalledWith({ notificationSettings: { projectStarted: false } }));
    await waitFor(() => expect(sw("Overdue — email").checked).toBe(false));
    expect(sw("Overdue — in-app").checked).toBe(true);
    expect(document.querySelectorAll("[data-changed]")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Reset Overdue to default" }));
    await waitFor(() =>
      expect(updateMe).toHaveBeenLastCalledWith({
        notificationSettings: { overdue: null, overdueEmail: null, overdueBrowser: null, overdueAfterHours: null },
      }),
    );
    await waitFor(() => expect(sw("Overdue — email").checked).toBe(true));
    expect(document.querySelectorAll("[data-changed]")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Reset all to default" }));
    await waitFor(() => expect(updateMe).toHaveBeenLastCalledWith({ resetNotificationSettings: true }));
    await waitFor(() => expect(document.querySelector("[data-changed]")).toBeNull());
    expect(sw("Project started — in-app").checked).toBe(true);
  });

  it("greys out the Email column when the master switch is off", async () => {
    await show(User, { emailNotifications: false });
    expect(screen.getByText(/Email is off in your profile/)).toBeTruthy();
    for (const row of ROWS) {
      expect(sw(`${row} — email`).disabled).toBe(true);
      expect(sw(`${row} — in-app`).disabled).toBe(false);
    }
  });

  it("disables the Email column when the workspace has no mail", async () => {
    await show(User, { mailConfigured: false });
    expect(screen.getByText("Email isn't set up for this workspace.")).toBeTruthy();
    expect(sw("Due — email").disabled).toBe(true);
    expect(sw("Due — in-app").disabled).toBe(false);
  });

  it("asks for browser permission only from the button, never on load", async () => {
    await show(User);
    expect(requestPermission).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Allow browser notifications" }));
    await waitFor(() => expect(requestPermission).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Browser notifications are allowed/)).toBeTruthy();
  });

  it("says 'blocked in this browser' and disables the Browser switches when permission is denied", async () => {
    permission = "denied";
    await show(User);
    expect(screen.getAllByText(/blocked in this browser/).length).toBeGreaterThan(0);
    for (const row of ROWS) {
      expect(sw(`${row} — browser`).disabled).toBe(true);
      expect(sw(`${row} — browser`).closest("label")!.getAttribute("title")).toMatch(/blocked in this browser/);
    }
    expect(screen.queryByRole("button", { name: "Allow browser notifications" })).toBeNull();
  });
});

describe("Settings > Notifications (template mode)", () => {
  it("renders the same rows and switches as the Profile section", async () => {
    await show(Template);
    await screen.findByRole("switch", { name: "Due — email" });
    expect(screen.getAllByRole("switch").map((s) => s.getAttribute("aria-label") ?? s.closest("label")!.textContent)).toEqual(
      ROWS.flatMap((row) => [`${row} — in-app`, `${row} — email`, `${row} — browser`]),
    );
  });

  it("edits the template, marks customised settings and resets them, with no permission prompt", async () => {
    await show(Template, { mailConfigured: false });
    await screen.findByRole("switch", { name: "Due — email" });
    // The template is the admin's to set whatever their own mail or browser state is.
    expect(sw("Due — email").disabled).toBe(false);
    expect(sw("Due — browser").disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Allow browser notifications" })).toBeNull();
    fireEvent.click(sw("Due — browser"));
    await waitFor(() => expect(updateTemplate).toHaveBeenCalledWith({ dueBrowser: false }));
    await waitFor(() => expect(sw("Due — browser").checked).toBe(false));
    expect(updateMe).not.toHaveBeenCalled();
    expect(document.querySelectorAll("[data-changed]")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Reset all to default" }));
    await waitFor(() => expect(updateTemplate).toHaveBeenLastCalledWith({ dueBrowser: null }));
    await waitFor(() => expect(sw("Due — browser").checked).toBe(true));
  });
});

describe("Profile > Email notifications", () => {
  it("renders on by default and saves the master switch", async () => {
    await show(EmailNotificationsSection);
    const master = sw("Email notifications");
    expect(master.checked).toBe(true);
    fireEvent.click(master);
    await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ emailNotifications: false }));
    await waitFor(() => expect(master.checked).toBe(false));
  });

  it("is disabled when the workspace has no mail", async () => {
    await show(EmailNotificationsSection, { mailConfigured: false });
    expect(sw("Email notifications").disabled).toBe(true);
    expect(screen.getByText("Email isn't set up for this workspace.")).toBeTruthy();
  });
});

// @vitest-environment jsdom
/*
 * Settings > Email lets an admin check the mail setup with a test email to their own
 * address or to a chosen one. The section is shown only to admins while mail is on, and reports whether the message
 * went out — including an OAuth token failure — without hiding the reason. The API is the real
 * `endpoints` object with the calls spied.
 */
import type { MailTestResultDTO, MeDTO } from "@powerscape/shared";
import { NOTIFICATION_SETTING_DEFAULTS } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { endpoints } from "../../api/endpoints";
import { appConfigQuery } from "../../queries/useAppConfig";
import { meQuery } from "../../queries/useAuth";
import { MailSection, SettingsPage } from "./SettingsPage";

const base: MeDTO = {
  id: 1,
  email: "admin@example.com",
  displayName: "Ada Admin",
  systemRole: "global_admin",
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
};

let sendTestEmail: MockInstance<typeof endpoints.sendTestEmail>;

beforeEach(() => {
  sendTestEmail = vi.spyOn(endpoints, "sendTestEmail").mockImplementation(async (body) => ({ sent: true, to: body?.to ?? "admin@example.com" }));
  // The Settings page's other sections read these; keep them quiet and empty.
  vi.spyOn(endpoints, "workspaceSettings").mockResolvedValue({ workingWeekends: false, timeZone: "UTC", teamBoardColor: "#6366f1", emailNotifications: true });
  vi.spyOn(endpoints, "notificationTemplate").mockResolvedValue({ settings: { ...NOTIFICATION_SETTING_DEFAULTS }, customised: {} });
  vi.spyOn(endpoints, "invitations").mockResolvedValue([]);
  vi.spyOn(endpoints, "users").mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function show(ui: () => ReactNode, opts: { me?: Partial<MeDTO>; mailEnabled?: boolean; empty?: boolean } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, { ...base, ...opts.me });
  qc.setQueryData(appConfigQuery.queryKey, { env: "development", mailEnabled: opts.mailEnabled ?? true, branding: { appName: null, logoUrl: null, logoLightUrl: null } });
  const router = createRouter({
    routeTree: createRootRoute({ component: ui }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  if (opts.empty) await waitFor(() => expect(document.body.textContent).toBe(""));
  else await screen.findAllByRole("heading", { level: 2 });
}

describe("Settings > Email", () => {
  it("sends a test email and says where it went", async () => {
    await show(MailSection);
    fireEvent.click(screen.getByRole("button", { name: /Send test email/ }));
    await waitFor(() => expect(sendTestEmail).toHaveBeenCalledWith({}));
    expect(await screen.findByText(/Test email sent to admin@example\.com/)).toBeTruthy();
  });

  it("sends to a chosen address and says where it went", async () => {
    await show(MailSection);
    fireEvent.change(screen.getByLabelText(/Send to/), { target: { value: "other@elsewhere.org" } });
    fireEvent.click(screen.getByRole("button", { name: /Send test email/ }));
    await waitFor(() => expect(sendTestEmail).toHaveBeenCalledWith({ to: "other@elsewhere.org" }));
    expect(await screen.findByText(/Test email sent to other@elsewhere\.org/)).toBeTruthy();
  });

  it("shows why the test email did not go out", async () => {
    const failure: MailTestResultDTO = { sent: false, to: "admin@example.com", error: "Could not get a mail sign-in token: invalid_client" };
    sendTestEmail.mockResolvedValue(failure);
    await show(MailSection);
    fireEvent.click(screen.getByRole("button", { name: /Send test email/ }));
    expect(await screen.findByText(/The test email to admin@example\.com did not go out: Could not get a mail sign-in token: invalid_client/)).toBeTruthy();
  });

  it("has the workspace's email notifications switch, saved through the workspace settings", async () => {
    const update = vi.spyOn(endpoints, "updateWorkspaceSettings").mockResolvedValue({ workingWeekends: false, timeZone: "UTC", teamBoardColor: "#6366f1", emailNotifications: false });
    await show(MailSection);
    const master = (await screen.findByRole("switch", { name: "Email notifications" })) as HTMLInputElement;
    await waitFor(() => expect(master.disabled).toBe(false));
    expect(master.checked).toBe(true);
    expect(screen.getByText(/notification emails follow each person's settings/)).toBeTruthy();
    fireEvent.click(master);
    await waitFor(() => expect(update).toHaveBeenCalledWith({ emailNotifications: false }));
  });

  it("is shown on the Settings page while mail is on, and not to a member, who has only the Tags tab", async () => {
    await show(SettingsPage);
    expect(screen.getByRole("button", { name: /Send test email/ })).toBeTruthy();

    cleanup();
    await show(SettingsPage, { me: { systemRole: "member" }, empty: true });
    expect(screen.queryByRole("button", { name: /Send test email/ })).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();

    cleanup();
    await show(SettingsPage, { mailEnabled: false });
    expect(screen.queryByRole("button", { name: /Send test email/ })).toBeNull();
  });
});
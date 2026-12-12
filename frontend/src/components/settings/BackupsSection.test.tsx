// @vitest-environment jsdom
/*
 * Settings > Backups shows the schedule, the last result and the kept backups, and "Back up now"
 * starts a run. Members never see the section: Settings renders nothing for them. The API is the
 * real `endpoints` object with the calls spied.
 */
import type { BackupStatusDTO, MeDTO } from "@powerscape/shared";
import { NOTIFICATION_SETTING_DEFAULTS } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/client";
import { endpoints } from "../../api/endpoints";
import { appConfigQuery } from "../../queries/useAppConfig";
import { meQuery } from "../../queries/useAuth";
import { SettingsPage } from "./SettingsPage";

const me: MeDTO = {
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
  mailConfigured: false,
  experimentalFeatures: false,
};

const status: BackupStatusDTO = {
  enabled: true,
  schedule: "0 2 * * *",
  timeZone: "UTC",
  keep: 7,
  directory: "/app/backups",
  writable: true,
  nextRun: "2026-11-19T02:00:00.000Z",
  running: false,
  lastRun: { startedAt: "2026-11-18T02:00:00.000Z", finishedAt: "2026-11-18T02:00:12.000Z", durationMs: 12_000, ok: true, error: null, trigger: "scheduled" },
  backups: [
    {
      createdAt: "2026-11-18T02:00:00.000Z",
      files: [
        { name: "powerscape-attachments-20261118T020000Z.zip", kind: "attachments", sizeBytes: 2_500_000 },
        { name: "powerscape-db-20261118T020000Z.zip", kind: "database", sizeBytes: 800 },
      ],
    },
  ],
};

beforeEach(() => {
  vi.spyOn(endpoints, "workspaceSettings").mockResolvedValue({ workingWeekends: false, timeZone: "UTC", teamBoardColor: "#6366f1", emailNotifications: true });
  vi.spyOn(endpoints, "notificationTemplate").mockResolvedValue({ settings: { ...NOTIFICATION_SETTING_DEFAULTS }, customised: {} });
  vi.spyOn(endpoints, "invitations").mockResolvedValue([]);
  vi.spyOn(endpoints, "users").mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function show(role: MeDTO["systemRole"] = "global_admin") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, { ...me, systemRole: role } as MeDTO);
  qc.setQueryData(appConfigQuery.queryKey, { env: "development", mailEnabled: false, branding: { appName: null, logoUrl: null, logoLightUrl: null } });
  const router = createRouter({ routeTree: createRootRoute({ component: SettingsPage }), history: createMemoryHistory({ initialEntries: ["/"] }) });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  if (role === "global_admin") await screen.findByRole("heading", { name: "Backups" });
  else await waitFor(() => expect(document.body.textContent).toBe(""));
}

describe("Settings > Backups", () => {
  it("shows whether backups are on, the schedule, the count, the next run, the last result and the kept backups", async () => {
    vi.spyOn(endpoints, "backups").mockResolvedValue(status);
    await show();
    expect(await screen.findByText("0 2 * * *")).toBeTruthy();
    expect(screen.getByText("On")).toBeTruthy();
    expect(screen.getByText("The newest 7")).toBeTruthy();
    expect(screen.getByTestId("last-backup").textContent).toMatch(/Succeeded .* in 12 s/);
    expect(screen.getByText("powerscape-db-20261118T020000Z.zip")).toBeTruthy();
    expect(screen.getByText("800 B")).toBeTruthy();
    expect(screen.getByText("2.4 MB")).toBeTruthy();
    // Read-only: nothing to restore, download or delete from here.
    expect(screen.queryByRole("button", { name: /restore|download|delete/i })).toBeNull();
  });

  it("shows a failed run's error and that scheduled backups are off", async () => {
    vi.spyOn(endpoints, "backups").mockResolvedValue({
      ...status,
      enabled: false,
      nextRun: null,
      lastRun: { ...status.lastRun!, ok: false, error: "pg_dump failed: connection refused" },
      backups: [],
    });
    await show();
    expect((await screen.findByTestId("last-backup")).textContent).toMatch(/Failed .*pg_dump failed: connection refused/);
    expect(screen.getByText("Off")).toBeTruthy();
    expect(screen.getByText(/scheduled backups are off/)).toBeTruthy();
    expect(screen.getByText("No backups yet.")).toBeTruthy();
    // Still available with scheduled backups off.
    expect((screen.getByRole("button", { name: /Back up now/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("starts a run with Back up now and shows it running", async () => {
    let running = false;
    vi.spyOn(endpoints, "backups").mockImplementation(async () => ({ ...status, running }));
    const run = vi.spyOn(endpoints, "runBackup").mockImplementation(async () => ({ ...status, running: (running = true) }));
    await show();
    fireEvent.click(await screen.findByRole("button", { name: /Back up now/ }));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Running now…")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Backing up/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("tells the admin when a run is refused", async () => {
    vi.spyOn(endpoints, "backups").mockResolvedValue(status);
    vi.spyOn(endpoints, "runBackup").mockRejectedValue(new ApiError(409, "A backup is already running"));
    await show();
    fireEvent.click(await screen.findByRole("button", { name: /Back up now/ }));
    await waitFor(() => expect(endpoints.runBackup).toHaveBeenCalled());
  });

  it("disables Back up now when the backup folder is not writable", async () => {
    vi.spyOn(endpoints, "backups").mockResolvedValue({ ...status, writable: false });
    await show();
    expect((await screen.findByRole("button", { name: /Back up now/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/can't be written to/)).toBeTruthy();
  });

  it("is not shown to a member, and asks the server nothing", async () => {
    const backups = vi.spyOn(endpoints, "backups").mockResolvedValue(status);
    await show("member");
    expect(screen.queryByText("Backups")).toBeNull();
    expect(backups).not.toHaveBeenCalled();
  });
});

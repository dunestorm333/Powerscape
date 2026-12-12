// @vitest-environment jsdom
/*
 * Profile > Email: the current address and the change form (password asked for unless the account
 * has none, off when the workspace has no mail, the pending address with Resend and Cancel), and
 * the page an emailed link opens. The API is the real `endpoints` object with the calls spied.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/client";
import { endpoints } from "../../api/endpoints";
import { meQuery } from "../../queries/useAuth";
import { ConfirmEmailPage } from "../auth/ConfirmEmailPage";
import { EmailSection } from "./ProfilePage";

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
  experimentalFeatures: false,
};
const pending = { newEmail: "new@example.com", requestedAt: "2026-01-01T10:00:00.000Z", expiresAt: "2026-01-02T10:00:00.000Z" };

async function show(ui: () => ReactNode, me: Partial<MeDTO> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, { ...base, ...me });
  vi.spyOn(endpoints, "me").mockResolvedValue({ ...base, ...me });
  const router = createRouter({
    routeTree: createRootRoute({ component: ui }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading");
  return qc;
}

beforeEach(() => {
  vi.spyOn(endpoints, "me").mockResolvedValue(base);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Profile > Email", () => {
  it("asks for the new address and the current password, and says the old address stays until confirmed", async () => {
    const request = vi.spyOn(endpoints, "requestEmailChange").mockResolvedValue(pending);
    await show(EmailSection);
    expect(screen.getByText("me@example.com")).toBeTruthy();
    const submit = screen.getByRole("button", { name: "Change email" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("New email address"), { target: { value: "new@example.com" } });
    fireEvent.change(screen.getByLabelText(/Current password/), { target: { value: "hunter2hunter2" } });
    fireEvent.click(submit);
    await waitFor(() => expect(request).toHaveBeenCalledWith({ newEmail: "new@example.com", currentPassword: "hunter2hunter2" }));
  });

  it("doesn't ask for a password from an account without one", async () => {
    const request = vi.spyOn(endpoints, "requestEmailChange").mockResolvedValue(pending);
    await show(EmailSection, { hasPassword: false });
    expect(screen.queryByLabelText(/Current password/)).toBeNull();
    fireEvent.change(screen.getByLabelText("New email address"), { target: { value: "new@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Change email" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ newEmail: "new@example.com" }));
  });

  it("shows the server's refusal", async () => {
    vi.spyOn(endpoints, "requestEmailChange").mockRejectedValue(new ApiError(409, "That email address is already in use", undefined, "email_in_use"));
    await show(EmailSection);
    fireEvent.change(screen.getByLabelText("New email address"), { target: { value: "taken@example.com" } });
    fireEvent.change(screen.getByLabelText(/Current password/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Change email" }));
    expect(await screen.findByText(/already in use/)).toBeTruthy();
  });

  it("is disabled with the mail note when mail isn't configured", async () => {
    await show(EmailSection, { mailConfigured: false });
    expect(screen.getByText(/a new address can't be verified/)).toBeTruthy();
    expect((screen.getByLabelText("New email address") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Change email" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the pending address with Resend and Cancel", async () => {
    const resend = vi.spyOn(endpoints, "resendEmailChange").mockResolvedValue(pending);
    const cancel = vi.spyOn(endpoints, "cancelEmailChange").mockResolvedValue(undefined);
    await show(EmailSection, { pendingEmailChange: pending });
    expect(screen.getByRole("status").textContent).toContain("new@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Resend link" }));
    await waitFor(() => expect(resend).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Cancel change" }));
    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
  });
});

describe("Confirm email page", () => {
  it("redeems the link once and confirms the new address", async () => {
    const confirm = vi.spyOn(endpoints, "confirmEmailChange").mockResolvedValue({ ...base, email: "new@example.com" });
    await show(() => <ConfirmEmailPage token="tok" />);
    expect(await screen.findByText(/Your email is now new@example\.com/)).toBeTruthy();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith("tok");
  });

  it.each([
    [400, "Link not valid"],
    [403, "Wrong account"],
    [409, "Address already in use"],
  ])("says so when the link fails with %i", async (status, title) => {
    vi.spyOn(endpoints, "confirmEmailChange").mockRejectedValue(new ApiError(status, "nope"));
    await show(() => <ConfirmEmailPage token="tok" />);
    expect(await screen.findByRole("heading", { name: title })).toBeTruthy();
  });
});

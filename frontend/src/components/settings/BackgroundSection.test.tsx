// @vitest-environment jsdom
/*
 * Profile > Board background: uploads a chosen image, shows it, and removes it again.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "../../api/endpoints";
import { meQuery } from "../../queries/useAuth";
import { BackgroundSection } from "./BackgroundSection";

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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show(me: MeDTO) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  render(
    <QueryClientProvider client={qc}>
      <BackgroundSection />
    </QueryClientProvider>,
  );
}

describe("Profile > Board background", () => {
  it("uploads the chosen image and shows it", async () => {
    const url = "/api/backgrounds/00000000-0000-0000-0000-000000000000.png";
    const upload = vi.spyOn(api, "uploadBackground").mockResolvedValue({ ...base, backgroundUrl: url });
    show(base);
    expect(screen.getByText("No background")).toBeTruthy();
    const file = new File([new Uint8Array([1])], "sky.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Upload board background"), { target: { files: [file] } });
    await waitFor(() => expect(upload).toHaveBeenCalledWith(file));
    const img = (await screen.findByAltText("Your board background")) as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(url);
    expect(screen.getByRole("button", { name: /Replace/ })).toBeTruthy();
  });

  it("removes it", async () => {
    const remove = vi.spyOn(api.endpoints, "removeBackground").mockResolvedValue(base);
    show({ ...base, backgroundUrl: "/api/backgrounds/00000000-0000-0000-0000-000000000000.png" });
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(remove).toHaveBeenCalled());
    expect(await screen.findByText("No background")).toBeTruthy();
  });

  it("switches the background off and on without removing it", async () => {
    const url = "/api/backgrounds/00000000-0000-0000-0000-000000000000.png";
    const updateMe = vi.spyOn(api.endpoints, "updateMe").mockResolvedValue({ ...base, backgroundUrl: url, backgroundEnabled: false });
    const remove = vi.spyOn(api.endpoints, "removeBackground");
    show({ ...base, backgroundUrl: url });
    const toggle = screen.getByRole("switch", { name: "Show background" }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ backgroundEnabled: false }));
    expect(remove).not.toHaveBeenCalled();
    // The image stays on the page, ready to switch back on.
    expect(screen.getByAltText("Your board background")).toBeTruthy();
  });

  it("can't be switched without an image", () => {
    show(base);
    expect((screen.getByRole("switch", { name: "Show background" }) as HTMLInputElement).disabled).toBe(true);
  });
});

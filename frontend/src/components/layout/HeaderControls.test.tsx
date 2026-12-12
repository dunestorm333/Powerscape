// @vitest-environment jsdom
/*
 * The header's environment label (DEV MODE / STG MODE, nothing in production) and its theme
 * button, which cycles Light → Dark → Device, saves each step to the account, applies it to the
 * page at once and rolls back with a toast when the save fails. On Settings the breadcrumb ends
 * with the open tab.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type AppEnv, type MeDTO, type ProfileUpdateInput, type ThemePreference } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { endpoints } from "../../api/endpoints";
import { useThemeSync } from "../../lib/theme";
import { meQuery } from "../../queries/useAuth";
import { appConfigQuery } from "../../queries/useAppConfig";
import { workspaceKeys } from "../../queries/useWorkspaces";
import { useUiStore } from "../../stores/uiStore";
import { Breadcrumb, EnvLabel } from "./AppShell";
import { nextTheme, ThemeButton } from "./ThemeButton";

const base: MeDTO = {
  id: 1,
  email: "me@example.com",
  displayName: "Me",
  systemRole: "member",
  isActive: true,
  avatarUrl: null,
  themePreference: "light",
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

let updateMe: MockInstance<typeof endpoints.updateMe>;
let toast: (input: { message: string; tone?: "info" | "error" }) => void;
const originalToast = useUiStore.getState().toast;
const originalMatchMedia = window.matchMedia;

beforeEach(() => {
  updateMe = vi.spyOn(endpoints, "updateMe").mockImplementation(async (input: ProfileUpdateInput) => ({
    ...base,
    ...(input.themePreference ? { themePreference: input.themePreference } : {}),
  }));
  toast = vi.fn();
  useUiStore.setState({ toasts: [], toast });
  // The device prefers dark, so "Device" resolves to dark.
  window.matchMedia = ((query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList) as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useUiStore.setState({ toasts: [], toast: originalToast });
  window.matchMedia = originalMatchMedia;
  delete document.documentElement.dataset.theme;
});

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
}

function Themed() {
  useThemeSync();
  return <ThemeButton />;
}

function showButton(theme: ThemePreference) {
  const qc = client();
  const me: MeDTO = { ...base, themePreference: theme };
  qc.setQueryData(meQuery.queryKey, me);
  render(
    <QueryClientProvider client={qc}>
      <Themed />
    </QueryClientProvider>,
  );
}

const themeButton = () => screen.getByRole("button", { name: /^Theme:/ });

describe("the environment label", () => {
  function showLabel(env: AppEnv) {
    const qc = client();
    qc.setQueryData(appConfigQuery.queryKey, { env, mailEnabled: false, branding: { appName: null, logoUrl: null, logoLightUrl: null } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <EnvLabel />
      </QueryClientProvider>,
    );
    return container;
  }

  it("reads Dev Mode on development and Stg Mode on staging, shown in capitals", () => {
    expect(showLabel("development").textContent).toBe("Dev Mode");
    cleanup();
    const staging = showLabel("staging");
    expect(staging.textContent).toBe("Stg Mode");
    expect(staging.querySelector("span")!.className).toContain("uppercase");
  });

  it("shows nothing in production", () => {
    expect(showLabel("production").textContent).toBe("");
  });
});

describe("the theme button", () => {
  it("cycles Light → Dark → Device → Light", () => {
    expect(nextTheme("light")).toBe("dark");
    expect(nextTheme("dark")).toBe("system");
    expect(nextTheme("system")).toBe("light");
  });

  it.each([
    ["light", "Theme: Light. Switch to Dark"],
    ["dark", "Theme: Dark. Switch to Device"],
    ["system", "Theme: Device. Switch to Light"],
  ] as const)("names the current and next setting on %s", (theme, label) => {
    showButton(theme);
    expect(themeButton().getAttribute("aria-label")).toBe(label);
    expect(themeButton().getAttribute("title")).toBe(label);
    expect(themeButton().getAttribute("data-theme-button")).toBe(theme);
  });

  it("saves each click's setting and applies it to the page at once", async () => {
    showButton("light");
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("light"));

    fireEvent.click(themeButton());
    await waitFor(() => expect(updateMe).toHaveBeenLastCalledWith({ themePreference: "dark" }));
    await waitFor(() => expect(themeButton().getAttribute("data-theme-button")).toBe("dark"));
    expect(document.documentElement.dataset.theme).toBe("dark");

    fireEvent.click(themeButton());
    await waitFor(() => expect(updateMe).toHaveBeenLastCalledWith({ themePreference: "system" }));
    await waitFor(() => expect(themeButton().getAttribute("data-theme-button")).toBe("system"));
    expect(document.documentElement.dataset.theme).toBe("dark");

    fireEvent.click(themeButton());
    await waitFor(() => expect(updateMe).toHaveBeenLastCalledWith({ themePreference: "light" }));
    await waitFor(() => expect(themeButton().getAttribute("data-theme-button")).toBe("light"));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(toast).not.toHaveBeenCalled();
  });

  it("rolls back and shows an error toast when the save fails", async () => {
    updateMe.mockRejectedValue(new Error("Server unavailable"));
    showButton("light");
    fireEvent.click(themeButton());
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ tone: "error" })));
    expect(themeButton().getAttribute("data-theme-button")).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});

describe("the breadcrumb on Settings", () => {
  async function at(url: string, systemRole: MeDTO["systemRole"] = "global_admin", myRole: "admin" | "member" = "admin") {
    vi.spyOn(endpoints, "projects").mockReturnValue(new Promise(() => {}));
    const qc = client();
    const me: MeDTO = { ...base, systemRole };
    qc.setQueryData(meQuery.queryKey, me);
    qc.setQueryData(workspaceKeys.list(), [{ id: 1, name: "Default", myRole }]);
    const router = createRouter({
      routeTree: createRootRoute({ component: Breadcrumb }),
      history: createMemoryHistory({ initialEntries: [url] }),
    });
    render(
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await act(async () => {
      await router.load();
    });
    return screen.getByRole("navigation", { name: "Breadcrumb" });
  }

  it.each([
    ["/settings", "Global"],
    ["/settings?tab=workspace", "Workspace"],
    ["/settings?tab=tags", "Tags"],
  ])("%s ends with the %s tab", async (url, label) => {
    const nav = await at(url);
    await waitFor(() => expect(nav.querySelector("[data-settings-crumb]")?.textContent).toBe(label));
    expect(nav.querySelector('[aria-current="page"]')!.textContent).toBe(label);
    // The workspace switcher comes first, with no chevron before the page; the tab follows one.
    const items = [...nav.querySelectorAll("ol > li")];
    expect(items[0]!.querySelector("[data-workspace-switcher]")).not.toBeNull();
    expect(items.slice(1).map((li) => li.textContent)).toEqual(["Settings", "", label]);
  });

  it("ends with Workspace for a workspace admin, who has only that tab", async () => {
    const nav = await at("/settings", "member");
    await waitFor(() => expect(nav.querySelector("[data-settings-crumb]")?.textContent).toBe("Workspace"));
  });

  it("ends with Tags for a member, who has only that tab, whatever the URL asks", async () => {
    const nav = await at("/settings?tab=workspace", "member", "member");
    await waitFor(() => expect(nav.querySelector("[data-settings-crumb]")?.textContent).toBe("Tags"));
  });

  it("adds no tab crumb on other pages", async () => {
    const nav = await at("/board");
    const items = [...nav.querySelectorAll("ol > li")];
    expect(items.slice(1).map((li) => li.textContent)).toEqual(["Personal Board"]);
    expect(nav.querySelector("[data-settings-crumb]")).toBeNull();
  });
});

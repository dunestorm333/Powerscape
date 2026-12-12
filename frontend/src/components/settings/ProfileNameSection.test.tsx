// @vitest-environment jsdom
/*
 * Profile > Name shows the account's display name in a field and saves it trimmed on submit,
 * leaving Save off until the draft differs and refusing an empty name. The API is the real
 * `endpoints` object with `updateMe` spied.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type ProfileUpdateInput } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { endpoints } from "../../api/endpoints";
import { meQuery } from "../../queries/useAuth";
import { useUiStore } from "../../stores/uiStore";
import { NameSection } from "./ProfilePage";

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

let updateMe: MockInstance<typeof endpoints.updateMe>;
let toast: (input: { message: string; tone?: "info" | "error" }) => void;
const originalToast = useUiStore.getState().toast;

beforeEach(() => {
  // The server's copy of the account: each save merges into it, like PATCH /api/auth/me.
  let saved = base;
  updateMe = vi.spyOn(endpoints, "updateMe").mockImplementation(async (input: ProfileUpdateInput) => {
    saved = { ...saved, ...(input.displayName === undefined ? {} : { displayName: input.displayName }) };
    return saved;
  });
  toast = vi.fn();
  useUiStore.setState({ toasts: [], toast });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useUiStore.setState({ toasts: [], toast: originalToast });
});

async function show(me: Partial<MeDTO> = {}) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  });
  qc.setQueryData(meQuery.queryKey, { ...base, ...me });
  const router = createRouter({
    routeTree: createRootRoute({ component: NameSection }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { level: 2 });
}

const saveButton = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

describe("Profile > Name", () => {
  it("shows the account's name, with Save off until the draft changes", async () => {
    await show({ displayName: "Ada Lovelace" });
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("Ada Lovelace");
    expect(saveButton().disabled).toBe(true);

    fireEvent.change(input, { target: { value: "Ada Byron" } });
    expect(saveButton().disabled).toBe(false);
  });

  it("saves the name trimmed and follows the saved account", async () => {
    await show({ displayName: "Ada Lovelace" });
    const input = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "  Ada Byron  " } });
    fireEvent.click(saveButton());

    await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ displayName: "Ada Byron" }));
    await waitFor(() => expect(input.value).toBe("Ada Byron"));
    expect(toast).toHaveBeenCalledWith({ message: "Name saved." });
  });

  it("reverts the draft on Escape instead of closing the page", async () => {
    await show({ displayName: "Ada Lovelace" });
    const input = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Ada Byron" } });
    expect(input.value).toBe("Ada Byron");

    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("Ada Lovelace");
    expect(saveButton().disabled).toBe(true);
  });

  it("won't save an empty or whitespace-only name", async () => {
    await show({ displayName: "Ada Lovelace" });
    const input = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "   " } });

    expect(screen.getByText("The name can't be empty.")).toBeTruthy();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(saveButton().disabled).toBe(true);
    expect(updateMe).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
/*
 * The Members card: the Global Admin and workspace admins are project admins and their role is locked; an email with no
 * account in the workspace is offered an invitation.
 */
import type { MeDTO, ProjectDetailDTO, ProjectDTO, UserDTO } from "@powerscape/shared";
import { NOTIFICATION_SETTING_DEFAULTS } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { meQuery } from "../../queries/useAuth";
import { workspaceKeys } from "../../queries/useWorkspaces";
import { MembersCard } from "./ProjectDetail";

const user = (id: number, name: string, systemRole: UserDTO["systemRole"]): UserDTO => ({
  id,
  email: `${name}@example.com`,
  displayName: name,
  systemRole,
  isActive: true,
  avatarUrl: null,
  themePreference: "system",
  accentColor: "#6366f1",
  hasPassword: true,
  currentWorkspaceId: 1,
});

const detail = {
  project: { id: 5, name: "Alpha", ownerId: 1, status: "active", workspaceId: 1 } as ProjectDTO,
  dependencies: [],
  members: [
    { userId: 1, role: "admin", isOwner: true, displayName: "Owner", email: "owner@example.com", systemRole: "member", isWorkspaceAdmin: false },
    { userId: 2, role: "admin", isOwner: false, displayName: "Wendy", email: "wendy@example.com", systemRole: "global_admin", isWorkspaceAdmin: false },
    { userId: 3, role: "editor", isOwner: false, displayName: "Eddie", email: "eddie@example.com", systemRole: "member", isWorkspaceAdmin: false },
    { userId: 7, role: "admin", isOwner: false, displayName: "Wade", email: "wade@example.com", systemRole: "member", isWorkspaceAdmin: true },
  ],
} as ProjectDetailDTO;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const me: MeDTO = {
  ...user(1, "Owner", "member"),
  notificationSettings: { ...NOTIFICATION_SETTING_DEFAULTS },
  notificationOverrides: {},
  notificationTemplate: { ...NOTIFICATION_SETTING_DEFAULTS },
  pendingEmailChange: null,
  backgroundUrl: null,
  backgroundEnabled: true,
  mailConfigured: true,
  experimentalFeatures: false,
};

function show(myWorkspaceRole: "admin" | "member" = "admin") {
  const people = [user(4, "Gail", "global_admin"), user(6, "Mo", "member"), user(8, "Ada", "member")];
  const workspaceMembers = [
    { userId: 8, displayName: "Ada", email: "Ada@example.com", avatarUrl: null, accentColor: "#6366f1", isActive: true, role: "admin" as const, isGlobalAdmin: false },
    { userId: 6, displayName: "Mo", email: "Mo@example.com", avatarUrl: null, accentColor: "#6366f1", isActive: true, role: "member" as const, isGlobalAdmin: false },
  ];
  vi.spyOn(endpoints, "users").mockResolvedValue(people);
  vi.spyOn(endpoints, "workspaceMembers").mockResolvedValue(workspaceMembers);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  qc.setQueryData(workspaceKeys.list(), [{ id: 1, name: "Default", myRole: myWorkspaceRole }]);
  qc.setQueryData(["users"], people);
  qc.setQueryData(workspaceKeys.members(1), workspaceMembers);
  render(
    <QueryClientProvider client={qc}>
      <MembersCard detail={detail} isAdmin />
    </QueryClientProvider>,
  );
}

describe("MembersCard", () => {
  it("locks an admin's role to Admin and leaves other members editable", () => {
    show();
    expect((screen.getByLabelText("Role for Wendy") as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByLabelText("Role for Eddie") as HTMLSelectElement).disabled).toBe(false);
  });

  it("locks a workspace admin's role, since they administer every project in the workspace", () => {
    show();
    const role = screen.getByLabelText("Role for Wade") as HTMLSelectElement;
    expect(role.disabled).toBe(true);
    expect(role.title).toMatch(/Workspace admins/);
  });

  it("adds a workspace admin as a project admin whatever the role picker said", async () => {
    const add = vi.spyOn(endpoints, "addMember").mockResolvedValue([]);
    show();
    fireEvent.change(screen.getByLabelText("User"), { target: { value: "8" } });
    const role = screen.getByLabelText("Role") as HTMLSelectElement;
    expect(role.value).toBe("admin");
    expect(role.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    await waitFor(() => expect(add).toHaveBeenCalledWith(5, { userId: 8, role: "admin" }));
  });

  it("lets a member's role be changed to viewer or editor", async () => {
    const add = vi.spyOn(endpoints, "addMember").mockResolvedValue([]);
    show();
    fireEvent.change(screen.getByLabelText("Role for Eddie"), { target: { value: "viewer" } });
    await waitFor(() => expect(add).toHaveBeenCalledWith(5, { userId: 3, role: "viewer" }));
  });

  it("adds a chosen admin as an admin whatever the role picker said", async () => {
    const add = vi.spyOn(endpoints, "addMember").mockResolvedValue([]);
    show();
    fireEvent.change(screen.getByLabelText("User"), { target: { value: "4" } });
    const role = screen.getByLabelText("Role") as HTMLSelectElement;
    expect(role.value).toBe("admin");
    expect(role.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    await waitFor(() => expect(add).toHaveBeenCalledWith(5, { userId: 4, role: "admin" }));
  });

  it("adds an address already in the workspace without an invitation", async () => {
    const add = vi.spyOn(endpoints, "addMember").mockResolvedValue([]);
    const invite = vi.spyOn(endpoints, "createInvitation");
    show();
    fireEvent.change(screen.getByRole("textbox", { name: "Add by email" }), { target: { value: "MO@example.com" } });
    fireEvent.submit(screen.getByRole("form", { name: "Add by email" }));
    await waitFor(() => expect(add).toHaveBeenCalledWith(5, { userId: 6, role: "editor" }));
    expect(invite).not.toHaveBeenCalled();
  });

  it("offers to invite an address with no account, into the workspace and this project", async () => {
    const invite = vi.spyOn(endpoints, "createInvitation").mockResolvedValue({ appliedDirectly: true });
    show();
    fireEvent.change(screen.getByRole("textbox", { name: "Add by email" }), { target: { value: "new@example.com" } });
    fireEvent.change(screen.getByLabelText("Role for the address"), { target: { value: "viewer" } });
    fireEvent.submit(screen.getByRole("form", { name: "Add by email" }));
    expect(await screen.findByText(/No one in this workspace has the address new@example.com/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Invite" }));
    await waitFor(() =>
      expect(invite).toHaveBeenCalledWith({
        email: "new@example.com",
        workspaces: [{ workspaceId: 1, role: "member" }],
        projects: [{ projectId: 5, role: "viewer" }],
      }),
    );
    expect(await screen.findByText(/already has an account/)).toBeTruthy();
  });

  it("offers no invite to a project admin who isn't a workspace admin", async () => {
    show("member");
    fireEvent.change(screen.getByRole("textbox", { name: "Add by email" }), { target: { value: "new@example.com" } });
    fireEvent.submit(screen.getByRole("form", { name: "Add by email" }));
    expect(await screen.findByText(/No one in this workspace has the address new@example.com/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Invite" })).toBeNull();
  });
});

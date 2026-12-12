// @vitest-environment jsdom
/*
 * The workspace dialogs: "New workspace…" creates and hands the new workspace on; "Manage
 * members…" lets admins add members and make them admins, keeps taking the admin role away (and
 * removing an admin) for the Global Admin, never lets anyone change their own role, and invites
 * by email into the workspace and its projects.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type UserDTO, type WorkspaceDTO, type WorkspaceMemberDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { meQuery } from "../../queries/useAuth";
import { ManageMembersDialog, memberPowers, NewWorkspaceDialog } from "./WorkspaceDialogs";

function makeMe(systemRole: MeDTO["systemRole"]): MeDTO {
  return {
    id: 1,
    email: "me@example.com",
    displayName: "Me",
    systemRole,
    isActive: true,
    avatarUrl: null,
    themePreference: "dark",
    accentColor: "#6366f1",
    hasPassword: true,
    currentWorkspaceId: 7,
    notificationSettings: { ...NOTIFICATION_SETTING_DEFAULTS },
    notificationOverrides: {},
    notificationTemplate: { ...NOTIFICATION_SETTING_DEFAULTS },
    pendingEmailChange: null,
    backgroundUrl: null,
    backgroundEnabled: true,
    mailConfigured: true,
    experimentalFeatures: false,
  };
}

const member = (userId: number, displayName: string, role: WorkspaceMemberDTO["role"]): WorkspaceMemberDTO => ({
  userId,
  displayName,
  email: `${displayName.toLowerCase()}@example.com`,
  avatarUrl: null,
  accentColor: "#6366f1",
  isActive: true,
  role,
  isGlobalAdmin: false,
});

const user = (id: number, displayName: string): UserDTO => ({
  id,
  email: `${displayName.toLowerCase()}@example.com`,
  displayName,
  systemRole: "member",
  isActive: true,
  avatarUrl: null,
  themePreference: "system",
  accentColor: "#6366f1",
  hasPassword: true,
  currentWorkspaceId: null,
});

const WORKSPACE: WorkspaceDTO = { id: 7, name: "Design", myRole: "admin" };
const MEMBERS = [member(1, "Me", "admin"), member(2, "Ada", "admin"), member(3, "Bo", "member")];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function client(me: MeDTO) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  return qc;
}

function showMembers(role: MeDTO["systemRole"]) {
  vi.spyOn(endpoints, "workspaceMembers").mockResolvedValue(MEMBERS);
  vi.spyOn(endpoints, "team").mockResolvedValue([]);
  vi.spyOn(endpoints, "allUsers").mockResolvedValue([user(1, "Me"), user(2, "Ada"), user(3, "Bo"), user(4, "Cy")]);
  vi.spyOn(endpoints, "projects").mockResolvedValue({
    projects: [
      { id: 11, name: "Website", workspaceId: 7, status: "active" },
      { id: 12, name: "Elsewhere", workspaceId: 8, status: "active" },
    ],
  } as never);
  render(
    <QueryClientProvider client={client(makeMe(role))}>
      <ManageMembersDialog workspace={WORKSPACE} open onClose={() => undefined} />
    </QueryClientProvider>,
  );
}

describe("memberPowers", () => {
  it("lets admins promote and remove members, and only the Global Admin demote or remove admins", () => {
    const admin = { id: 1, isGlobalAdmin: false };
    const global = { id: 1, isGlobalAdmin: true };
    expect(memberPowers(admin, { userId: 3, role: "member" })).toEqual({ promote: true, demote: false, remove: true });
    expect(memberPowers(admin, { userId: 2, role: "admin" })).toEqual({ promote: false, demote: false, remove: false });
    expect(memberPowers(global, { userId: 2, role: "admin" })).toEqual({ promote: false, demote: true, remove: true });
  });

  it("never lets anyone change their own role", () => {
    expect(memberPowers({ id: 1, isGlobalAdmin: true }, { userId: 1, role: "admin" })).toEqual({ promote: false, demote: false, remove: false });
    expect(memberPowers({ id: 1, isGlobalAdmin: false }, { userId: 1, role: "member" })).toEqual({ promote: false, demote: false, remove: false });
  });
});

describe("ManageMembersDialog", () => {
  it("lists the members with their roles, and a workspace admin can promote but not demote", async () => {
    const update = vi.spyOn(endpoints, "updateWorkspaceMember").mockResolvedValue({});
    showMembers("member");
    const bo = await screen.findByText("Bo");
    const boRow = bo.closest("li")!;
    expect(within(boRow).getByText("Member")).toBeTruthy();
    const adaRow = screen.getByText("Ada").closest("li")!;
    // An admin's role is a badge for a workspace admin: only the Global Admin takes it away.
    expect(within(adaRow).getByText("Admin")).toBeTruthy();
    expect(within(adaRow).queryByRole("combobox")).toBeNull();
    expect(within(adaRow).queryByRole("button", { name: /Remove Ada/ })).toBeNull();
    // Their own row has no controls.
    const meRow = screen.getByText("You").closest("li")!;
    expect(within(meRow).queryAllByRole("button")).toHaveLength(0);
    expect(within(meRow).queryByRole("combobox")).toBeNull();

    const role = within(boRow).getByRole("combobox", { name: "Role of Bo" }) as HTMLSelectElement;
    expect(role.value).toBe("member");
    fireEvent.change(role, { target: { value: "admin" } });
    await waitFor(() => expect(update).toHaveBeenCalledWith(7, 3, "admin"));
  });

  it("lets the Global Admin take the admin role away and remove an admin", async () => {
    const update = vi.spyOn(endpoints, "updateWorkspaceMember").mockResolvedValue({});
    const remove = vi.spyOn(endpoints, "removeWorkspaceMember").mockResolvedValue(undefined);
    showMembers("global_admin");
    const adaRow = (await screen.findByText("Ada")).closest("li")!;
    fireEvent.change(within(adaRow).getByRole("combobox", { name: "Role of Ada" }), { target: { value: "member" } });
    await waitFor(() => expect(update).toHaveBeenCalledWith(7, 2, "member"));
    fireEvent.click(within(adaRow).getByRole("button", { name: "Remove Ada from Design" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(7, 2));
  });

  it("adds an existing user picked from the list", async () => {
    const add = vi.spyOn(endpoints, "addWorkspaceMember").mockResolvedValue({});
    showMembers("member");
    await screen.findByText("Bo");
    const picker = (await screen.findByRole("combobox", { name: "Add someone" })) as HTMLSelectElement;
    await waitFor(() => expect(within(picker).getAllByRole("option").map((o) => o.textContent)).toEqual(["Add someone…", "Cy (cy@example.com)"]));
    fireEvent.change(picker, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    await waitFor(() => expect(add).toHaveBeenCalledWith(7, 4, "member"));
  });

  it("adds someone straight in as an admin when that role is picked", async () => {
    const add = vi.spyOn(endpoints, "addWorkspaceMember").mockResolvedValue({});
    showMembers("member");
    await screen.findByText("Bo");
    const picker = (await screen.findByRole("combobox", { name: "Add someone" })) as HTMLSelectElement;
    await waitFor(() => expect(within(picker).getAllByRole("option")).toHaveLength(2));
    fireEvent.change(picker, { target: { value: "4" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Role of the person added" }), { target: { value: "admin" } });
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));
    await waitFor(() => expect(add).toHaveBeenCalledWith(7, 4, "admin"));
  });

  it("invites by email into the workspace with a role, and into its projects", async () => {
    const invite = vi.spyOn(endpoints, "createInvitation").mockResolvedValue({
      invitation: { id: 1, email: "new@example.com" } as never,
      inviteUrl: "http://x/invite/abc",
      emailSent: true,
    });
    showMembers("member");
    const form = await screen.findByRole("form", { name: "Invite by email" });
    fireEvent.change(within(form).getByLabelText("Email"), { target: { value: "new@example.com" } });
    fireEvent.change(within(form).getByLabelText("Workspace role"), { target: { value: "admin" } });
    // Only this workspace's projects are offered.
    const website = await within(form).findByRole("checkbox", { name: "Website" });
    expect(within(form).queryByRole("checkbox", { name: "Elsewhere" })).toBeNull();
    fireEvent.click(website);
    fireEvent.change(within(form).getByLabelText("Project role on Website"), { target: { value: "editor" } });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(invite).toHaveBeenCalledWith({
        email: "new@example.com",
        workspaces: [{ workspaceId: 7, role: "admin" }],
        projects: [{ projectId: 11, role: "editor" }],
      }),
    );
    expect(await screen.findByText("Invitation sent to new@example.com.")).toBeTruthy();
  });
});

describe("NewWorkspaceDialog", () => {
  it("creates the workspace and hands it on", async () => {
    const created: WorkspaceDTO = { id: 9, name: "Research", myRole: "admin" };
    const create = vi.spyOn(endpoints, "createWorkspace").mockResolvedValue(created);
    const onCreated = vi.fn();
    const onClose = vi.fn();
    render(
      <QueryClientProvider client={client(makeMe("global_admin"))}>
        <NewWorkspaceDialog open onClose={onClose} onCreated={onCreated} />
      </QueryClientProvider>,
    );
    const create_ = screen.getByRole("button", { name: "Create workspace" }) as HTMLButtonElement;
    expect(create_.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "  Research " } });
    fireEvent.click(create_);
    await waitFor(() => expect(create).toHaveBeenCalledWith("Research"));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(created));
    expect(onClose).toHaveBeenCalled();
  });

  it("shows the server's refusal, such as a name already taken", async () => {
    const { ApiError } = await import("../../api/client");
    vi.spyOn(endpoints, "createWorkspace").mockRejectedValue(new ApiError(409, "A workspace with that name already exists"));
    render(
      <QueryClientProvider client={client(makeMe("global_admin"))}>
        <NewWorkspaceDialog open onClose={() => undefined} onCreated={() => undefined} />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "default" } });
    fireEvent.click(screen.getByRole("button", { name: "Create workspace" }));
    expect(await screen.findByText("A workspace with that name already exists")).toBeTruthy();
  });
});

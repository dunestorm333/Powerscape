// @vitest-environment jsdom
/* The Members card: Global and Workspace Admins are project admins and their role is locked. */
import type { ProjectDetailDTO, ProjectDTO, UserDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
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
});

const detail = {
  project: { id: 5, name: "Alpha", ownerId: 1, status: "active" } as ProjectDTO,
  dependencies: [],
  members: [
    { userId: 1, role: "admin", isOwner: true, displayName: "Owner", email: "owner@example.com", systemRole: "member" },
    { userId: 2, role: "admin", isOwner: false, displayName: "Wendy", email: "wendy@example.com", systemRole: "workspace_admin" },
    { userId: 3, role: "editor", isOwner: false, displayName: "Eddie", email: "eddie@example.com", systemRole: "member" },
  ],
} as ProjectDetailDTO;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show() {
  vi.spyOn(endpoints, "users").mockResolvedValue([user(4, "Gail", "global_admin"), user(6, "Mo", "member")]);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["users"], [user(4, "Gail", "global_admin"), user(6, "Mo", "member")]);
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
});

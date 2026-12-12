// @vitest-environment jsdom
/*
 * Settings' Tags tab lists task tags and project tags in two sections that stay independent: the
 * same name can exist in both, and adding to one never touches the other. The personal Personal Board
 * tags are a third list, created in the personal scope.
 */
import type { MeDTO, ProjectTagDTO, TagDTO } from "@powerscape/shared";
import { NOTIFICATION_SETTING_DEFAULTS } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { meQuery } from "../../queries/useAuth";
import { PersonalTagsSection, ProjectTagsSection, TagsSection } from "./TagsSection";

const me: MeDTO = {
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

let taskTags: TagDTO[];
let projectTags: ProjectTagDTO[];
let personalTags: TagDTO[];

beforeEach(() => {
  taskTags = [{ id: 1, name: "Urgent", color: "#ef4444" }];
  projectTags = [{ id: 1, name: "Urgent", color: "#10b981" }, { id: 2, name: "Internal", color: "#0ea5e9" }];
  vi.spyOn(endpoints, "tags").mockImplementation(async () => taskTags);
  vi.spyOn(endpoints, "projectTags").mockImplementation(async () => projectTags);
  personalTags = [{ id: 9, name: "Errand", color: "#22c55e" }];
  vi.spyOn(endpoints, "personalTags").mockImplementation(async () => personalTags);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  render(
    <QueryClientProvider client={qc}>
      <TagsSection />
      <ProjectTagsSection />
    </QueryClientProvider>,
  );
}

describe("Profile tag sections", () => {
  it("shows Task tags and Project tags, each with its own list", async () => {
    show();
    const task = screen.getByRole("region", { name: "Task tags" });
    const project = screen.getByRole("region", { name: "Project tags" });
    expect(within(task).getByRole("heading", { name: "Task tags" })).toBeTruthy();
    expect(within(project).getByRole("heading", { name: "Project tags" })).toBeTruthy();
    await waitFor(() => expect(within(project).getAllByText("Internal").length).toBeGreaterThan(0));
    expect(within(task).queryAllByText("Internal")).toHaveLength(0);
    // The same name lives in both lists.
    expect(within(task).getAllByText("Urgent").length).toBeGreaterThan(0);
    expect(within(project).getAllByText("Urgent").length).toBeGreaterThan(0);
  });

  it("adding a project tag calls the project tag API only", async () => {
    const createProject = vi.spyOn(endpoints, "createProjectTag").mockImplementation(async (b) => {
      const tag = { id: 3, name: b.name, color: b.color ?? "#6366f1" };
      projectTags = [...projectTags, tag];
      return tag;
    });
    const createTask = vi.spyOn(endpoints, "createTag");
    show();
    const project = screen.getByRole("region", { name: "Project tags" });
    fireEvent.change(within(project).getByLabelText("New project tag"), { target: { value: "Customer" } });
    fireEvent.click(within(project).getByRole("button", { name: "Add project tag" }));
    await waitFor(() => expect(createProject).toHaveBeenCalled());
    await waitFor(() => expect(within(project).getAllByText("Customer").length).toBeGreaterThan(0));
    expect(createTask).not.toHaveBeenCalled();
    expect(within(screen.getByRole("region", { name: "Task tags" })).queryAllByText("Customer")).toHaveLength(0);
  });

  it("keeps the personal Personal Board tags apart and creates them in the personal scope", async () => {
    const create = vi.spyOn(endpoints, "createTag").mockImplementation(async (b) => {
      const tag = { id: 10, name: b.name, color: b.color };
      personalTags = [...personalTags, tag];
      return tag;
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(meQuery.queryKey, me);
    render(
      <QueryClientProvider client={qc}>
        <TagsSection />
        <PersonalTagsSection />
      </QueryClientProvider>,
    );
    const personal = screen.getByRole("region", { name: "Personal Board tags" });
    await waitFor(() => expect(within(personal).getAllByText("Errand").length).toBeGreaterThan(0));
    expect(within(screen.getByRole("region", { name: "Task tags" })).queryAllByText("Errand")).toHaveLength(0);
    fireEvent.change(within(personal).getByLabelText("New task tag"), { target: { value: "Home" } });
    fireEvent.click(within(personal).getByRole("button", { name: "Add task tag" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: "Home", scope: "personal" })));
    await waitFor(() => expect(within(personal).getAllByText("Home").length).toBeGreaterThan(0));
    expect(within(screen.getByRole("region", { name: "Task tags" })).queryAllByText("Home")).toHaveLength(0);
  });
});

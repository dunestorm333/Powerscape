// @vitest-environment jsdom
/*
 * The focus view's Project tags picker: add, remove and make primary, read-only for viewers.
 * Writes go through the real hooks with `endpoints` spied.
 */
import type { ProjectTagDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { endpoints } from "../../api/endpoints";
import { projectTagKeys } from "../../queries/useProjectTags";
import { ProjectTagPicker } from "./ProjectTagPicker";

const tags: ProjectTagDTO[] = [
  { id: 1, name: "Alpha", color: "#6366f1" },
  { id: 2, name: "Beta", color: "#10b981" },
  { id: 3, name: "Gamma", color: "#f59e0b" },
];

let setTags: MockInstance<typeof endpoints.setProjectTags>;

beforeEach(() => {
  setTags = vi.spyOn(endpoints, "setProjectTags").mockResolvedValue({ tagIds: [], primaryTagId: null });
  vi.spyOn(endpoints, "projectTags").mockResolvedValue(tags);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show(canEdit: boolean, project = { id: 9, tagIds: [1, 2], primaryTagId: 1 }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(projectTagKeys.all, tags);
  render(
    <QueryClientProvider client={qc}>
      <ProjectTagPicker project={project} canEdit={canEdit} />
    </QueryClientProvider>,
  );
}

describe("ProjectTagPicker", () => {
  it("marks the primary tag and offers make primary on the others", () => {
    show(true);
    expect(screen.getByRole("button", { name: "Alpha is the primary tag" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Make Beta the primary tag" })).toBeTruthy();
  });

  it("makes another tag primary, keeping the set", async () => {
    show(true);
    fireEvent.click(screen.getByRole("button", { name: "Make Beta the primary tag" }));
    await waitFor(() => expect(setTags).toHaveBeenCalledWith(9, { tagIds: [1, 2], primaryTagId: 2 }));
  });

  it("removes a tag", async () => {
    show(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove tag Beta" }));
    await waitFor(() => expect(setTags).toHaveBeenCalledWith(9, { tagIds: [1] }));
  });

  it("adds a tag from the list", async () => {
    show(true);
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Gamma" }));
    await waitFor(() => expect(setTags).toHaveBeenCalledWith(9, { tagIds: [1, 2, 3] }));
  });

  it("is read-only for a viewer: chips and the primary mark, no controls", () => {
    show(false);
    expect(screen.getByText("Alpha")).toBeTruthy();
    expect(screen.getByText("Beta")).toBeTruthy();
    expect(screen.getByLabelText("Primary tag")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

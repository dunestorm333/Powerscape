// @vitest-environment jsdom
/*
 * Phase 6.17: the task sheet's Comments section. Rendering (links, mention chips, Former member,
 * the deleted placeholder, "(edited)", the MCP badge), Show older, the composer's keys
 * (Cmd/Ctrl+Enter posts, Escape clears), the mention picker, read on open, the archived
 * read-only state, the card menu's Comment… focus request and the ?comment= deep link. The API is
 * the real `endpoints` object with its calls spied.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type TaskCommentDTO, type TaskCommentPageDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { meQuery } from "../../queries/useAuth";
import { useUiStore } from "../../stores/uiStore";
import { TaskComments } from "./TaskComments";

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
  notificationSettings: { ...NOTIFICATION_SETTING_DEFAULTS },
  emailNotifications: true,
  mailConfigured: true,
};

const sam = { id: 2, name: "Sam Lee", avatarUrl: null, accentColor: "#22c55e" };
const TASK = 10;

function comment(id: number, over: Partial<TaskCommentDTO> = {}): TaskCommentDTO {
  return {
    id,
    taskId: TASK,
    author: sam,
    body: `Comment ${id}`,
    mentions: [],
    createdAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
    editedAt: null,
    deletedAt: null,
    viaKey: null,
    canEdit: false,
    canDelete: false,
    ...over,
  };
}

function page(comments: TaskCommentDTO[], over: Partial<TaskCommentPageDTO> = {}): TaskCommentPageDTO {
  return { taskId: TASK, comments, commentCount: comments.length, total: comments.length, hasOlder: false, nextBefore: null, canComment: true, ...over };
}

async function show({ url = "/", wrap = (n: ReactNode) => n }: { url?: string; wrap?: (n: ReactNode) => ReactNode } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  const router = createRouter({
    routeTree: createRootRoute({ component: () => wrap(<TaskComments taskId={TASK} />) }),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  const view = render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("button", { name: /^Comments/ });
  await waitFor(() => expect(screen.queryByText("Loading comments…")).toBeNull());
  return { ...view, qc };
}

let markRead: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  useUiStore.setState({ composeTaskId: null });
  markRead = vi.spyOn(endpoints, "markCommentsRead").mockResolvedValue({ taskId: TASK, readAt: new Date().toISOString(), notificationsRead: 0 });
  vi.spyOn(endpoints, "mentionCandidates").mockResolvedValue({
    users: [
      { id: 2, displayName: "Sam Lee", email: "sam@example.com", avatarUrl: null, accentColor: "#22c55e" },
      { id: 3, displayName: "Ana Silva", email: "ana@example.com", avatarUrl: null, accentColor: "#f97316" },
    ],
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("comment list", () => {
  it("renders links, mention chips by current name, Former member, deleted and edited comments, and the count", async () => {
    vi.spyOn(endpoints, "taskComments").mockResolvedValue(
      page(
        [
          comment(1, { body: "See https://example.com/a. Ask @[user:3] or @[user:99]\nthanks", mentions: [{ userId: 3, name: "Ana Silva" }] }),
          comment(2, { body: "", deletedAt: new Date().toISOString() }),
          comment(3, { body: "Fixed", editedAt: "2026-11-12T09:30:00.000Z", viaKey: "Laptop" }),
        ],
        { commentCount: 2 },
      ),
    );
    await show();
    expect(screen.getByRole("button", { name: /^Comments/ }).textContent).toBe("Comments· 2");
    expect(screen.getByRole("button", { name: /^Comments/ }).getAttribute("aria-expanded")).toBe("true");

    const items = within(screen.getByRole("list", { name: "Comments" })).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    const link = within(items[0]!).getByRole("link", { name: "https://example.com/a" });
    expect(link.getAttribute("href")).toBe("https://example.com/a");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(within(items[0]!).getByText("@Ana Silva").getAttribute("data-mention")).toBe("3");
    expect(within(items[0]!).getByText("@Former member").getAttribute("data-mention")).toBe("former");
    // Line breaks are kept (pre-wrap) in the text itself.
    expect(items[0]!.querySelector("[data-comment-text]")!.textContent).toContain("\nthanks");

    expect(within(items[1]!).getByText("Comment deleted")).toBeTruthy();
    expect(items[1]!.querySelector("[data-comment-text]")).toBeNull();

    const edited = within(items[2]!).getByText("(edited)");
    expect(edited.getAttribute("title")).toMatch(/^Edited /);
    expect(within(items[2]!).getByText("MCP")).toBeTruthy();
    expect(within(items[2]!).getByRole("tooltip").textContent).toContain("Laptop");
    // The time shows relative, with the exact time on hover.
    const time = items[2]!.querySelector("time")!;
    expect(time.textContent).toBe("3 h ago");
    expect(time.getAttribute("title")).toBeTruthy();
  });

  it("marks the task's comments read once when the section opens", async () => {
    vi.spyOn(endpoints, "taskComments").mockResolvedValue(page([comment(1)]));
    await show();
    await waitFor(() => expect(markRead).toHaveBeenCalledWith(TASK));
    expect(markRead).toHaveBeenCalledTimes(1);
  });

  it("shows the latest page with Show older above it, which loads the comments before", async () => {
    const spy = vi.spyOn(endpoints, "taskComments").mockImplementation(async (_id, { before } = {}) =>
      before === 31 ? page([comment(1), comment(2)], { commentCount: 32 }) : page([comment(31), comment(32)], { commentCount: 32, hasOlder: true, nextBefore: 31 }),
    );
    await show();
    expect(screen.getByRole("button", { name: /^Comments/ }).textContent).toBe("Comments· 32");
    expect(screen.queryByText("Comment 1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    await screen.findByText("Comment 1");
    expect(spy).toHaveBeenLastCalledWith(TASK, { before: 31 });
    const texts = [...document.querySelectorAll("[data-comment-text]")].map((e) => e.textContent);
    expect(texts).toEqual(["Comment 1", "Comment 2", "Comment 31", "Comment 32"]);
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("edits the author's own comment inline and deletes after a confirm", async () => {
    vi.spyOn(endpoints, "taskComments").mockResolvedValue(page([comment(5, { body: "Hi @[user:3]", mentions: [{ userId: 3, name: "Ana Silva" }], canEdit: true, canDelete: true })]));
    const edit = vi.spyOn(endpoints, "editComment").mockImplementation(async (id, body) => ({
      comment: comment(id, { body, mentions: [{ userId: 3, name: "Ana Silva" }], editedAt: new Date().toISOString(), canEdit: true, canDelete: true }),
      commentCount: 1,
    }));
    const del = vi.spyOn(endpoints, "deleteComment").mockImplementation(async (id) => ({
      comment: comment(id, { body: "", deletedAt: new Date().toISOString() }),
      commentCount: 0,
    }));
    await show();

    fireEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    const box = screen.getByRole("textbox", { name: "Edit comment" }) as HTMLTextAreaElement;
    expect(box.value).toBe("Hi @Ana Silva");
    fireEvent.change(box, { target: { value: "Hi @Ana Silva, done", selectionStart: 19 } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(edit).toHaveBeenCalledWith(5, "Hi @[user:3], done"));
    await screen.findByText("(edited)");

    fireEvent.click(screen.getByRole("button", { name: "Delete comment" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete comment" }));
    await waitFor(() => expect(del).toHaveBeenCalledWith(5));
    await screen.findByText("Comment deleted");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: /^Comments/ }).textContent).toBe("Comments· 0");
  });
});

describe("composer", () => {
  beforeEach(() => {
    vi.spyOn(endpoints, "taskComments").mockResolvedValue(page([]));
  });

  it("posts with Cmd+Enter and Ctrl+Enter, adding the comment and clearing the box, without reaching the sheet's form", async () => {
    let next = 100;
    const post = vi.spyOn(endpoints, "postComment").mockImplementation(async (_task, body) => ({ comment: comment(next++, { body, author: { ...sam, id: 1, name: "Me" } }), commentCount: next - 100 }));
    const outer = vi.fn();
    await show({ wrap: (n) => <div onKeyDown={outer}>{n}</div> });
    const box = screen.getByRole("textbox", { name: "Add a comment" }) as HTMLTextAreaElement;

    fireEvent.change(box, { target: { value: "  First  " } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(post).toHaveBeenCalledWith(TASK, "First"));
    await screen.findByText("First");
    expect(box.value).toBe("");

    fireEvent.change(box, { target: { value: "Second" } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await screen.findByText("Second");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Comments/ }).textContent).toBe("Comments· 2"));
    expect(outer).not.toHaveBeenCalled();
  });

  it("posts with the Post button, which is off while the box is empty", async () => {
    const post = vi.spyOn(endpoints, "postComment").mockResolvedValue({ comment: comment(7, { body: "Hey" }), commentCount: 1 });
    await show();
    const button = screen.getByRole("button", { name: "Post" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), { target: { value: "Hey" } });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(post).toHaveBeenCalledWith(TASK, "Hey"));
  });

  it("clears with Escape, and lets Escape through (closing the sheet) once it is empty", async () => {
    const outer = vi.fn();
    await show({ wrap: (n) => <div onKeyDown={(e) => e.key === "Escape" && outer()}>{n}</div> });
    const box = screen.getByRole("textbox", { name: "Add a comment" }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "draft" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box.value).toBe("");
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(outer).toHaveBeenCalledTimes(1);
  });

  it("counts down near the 5,000-character limit and won't post over it", async () => {
    await show();
    const box = screen.getByRole("textbox", { name: "Add a comment" });
    fireEvent.change(box, { target: { value: "x".repeat(4600) } });
    expect(screen.getByText("400 characters left")).toBeTruthy();
    fireEvent.change(box, { target: { value: "x".repeat(5001) } });
    expect(screen.getByText(/1 over the 5,000-character limit/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Post" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers people after @, filtered as you type, picked with the arrows and Enter, and posts the mention as a token", async () => {
    const post = vi.spyOn(endpoints, "postComment").mockResolvedValue({ comment: comment(8), commentCount: 1 });
    await show();
    const box = screen.getByRole("textbox", { name: "Add a comment" }) as HTMLTextAreaElement;
    await waitFor(() => expect(box.getAttribute("placeholder")).toMatch(/Type @/));

    fireEvent.change(box, { target: { value: "Hi @", selectionStart: 4 } });
    const list = screen.getByRole("listbox", { name: "Mention someone" });
    const names = (options: HTMLElement[]) => options.map((o) => o.querySelector(".truncate")!.textContent);
    expect(names(within(list).getAllByRole("option"))).toEqual(["Ana Silva", "Sam Lee"]);
    expect(box.getAttribute("aria-controls")).toBe(list.id);
    expect(box.getAttribute("aria-activedescendant")).toBe(within(list).getAllByRole("option")[0]!.id);

    fireEvent.keyDown(box, { key: "ArrowDown" });
    const second = within(list).getAllByRole("option")[1]!;
    expect(second.getAttribute("aria-selected")).toBe("true");
    expect(box.getAttribute("aria-activedescendant")).toBe(second.id);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("Hi @Sam Lee ");
    expect(screen.queryByRole("listbox")).toBeNull();

    // Filtered as you type; a click picks too.
    fireEvent.change(box, { target: { value: "Hi @Sam Lee and @an", selectionStart: 19 } });
    const filtered = within(screen.getByRole("listbox")).getAllByRole("option");
    expect(names(filtered)).toEqual(["Ana Silva"]);
    fireEvent.click(filtered[0]!);
    expect(box.value).toBe("Hi @Sam Lee and @Ana Silva ");

    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(post).toHaveBeenCalledWith(TASK, "Hi @[user:2] and @[user:3]"));
  });

  it("closes the picker with Escape without clearing the text", async () => {
    await show();
    const box = screen.getByRole("textbox", { name: "Add a comment" }) as HTMLTextAreaElement;
    await waitFor(() => expect(box.getAttribute("placeholder")).toMatch(/Type @/));
    fireEvent.change(box, { target: { value: "@s", selectionStart: 2 } });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box.value).toBe("@s");
  });

  it("shows no picker when nobody can be mentioned (My board)", async () => {
    vi.spyOn(endpoints, "mentionCandidates").mockResolvedValue({ users: [] });
    await show();
    const box = screen.getByRole("textbox", { name: "Add a comment" });
    fireEvent.change(box, { target: { value: "@", selectionStart: 1 } });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("has no composer on an archived task, keeping its comments", async () => {
    vi.mocked(endpoints.taskComments).mockResolvedValue(page([comment(1)], { canComment: false }));
    await show();
    expect(screen.getByText("Comment 1")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Post" })).toBeNull();
  });

  it("focuses the composer when the card menu's Comment… asked for it", async () => {
    useUiStore.setState({ composeTaskId: TASK });
    await show();
    const box = screen.getByRole("textbox", { name: "Add a comment" });
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(useUiStore.getState().composeTaskId).toBeNull();
  });
});

describe("deep link", () => {
  it("loads older pages until ?comment= is present, then highlights it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const spy = vi.spyOn(endpoints, "taskComments").mockImplementation(async (_id, { before } = {}) =>
        before === 31 ? page([comment(5), comment(6)]) : page([comment(31)], { hasOlder: true, nextBefore: 31 }),
      );
      await show({ url: "/?comment=5" });
      const target = await screen.findByText("Comment 5");
      expect(spy).toHaveBeenCalledWith(TASK, { before: 31 });
      const item = target.closest("li")!;
      await waitFor(() => expect(item.hasAttribute("data-highlighted")).toBe(true));
      expect(item.id).toBe("comment-5");
      await act(async () => {
        vi.advanceTimersByTime(3000);
      });
      expect(item.hasAttribute("data-highlighted")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

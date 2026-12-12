// @vitest-environment jsdom
/*
 * The task sheet's Comments section. Rendering (links, mention chips, Former
 * member, reference chips, deleted placeholders, "(edited)", the MCP badge), Show older, the
 * composer's keys (Cmd/Ctrl+Enter posts, Escape clears), the mention and `!` reference pickers (with the tints behind the text),
 * read on open (and the merged read's summaries), the archived read-only state, the card menu's
 * Comment… focus request and the ?comment= deep link. The merged thread: sub-task chips after the
 * author and the opener they call. The API is the real `endpoints` object with its calls spied.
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
import { TaskComments, type CommentTaskOpener } from "./TaskComments";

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

const sam = { id: 2, name: "Sam Lee", avatarUrl: null, accentColor: "#22c55e" };
const TASK = 10;

function comment(id: number, over: Partial<TaskCommentDTO> = {}): TaskCommentDTO {
  return {
    id,
    taskId: TASK,
    author: sam,
    body: `Comment ${id}`,
    mentions: [],
    references: [],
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
  return { taskId: TASK, comments, commentCount: comments.length, total: comments.length, hasOlder: false, nextBefore: null, canComment: true, threadTasks: [], ...over };
}

async function show({
  url = "/",
  wrap = (n: ReactNode) => n,
  opener = () => null,
  setup,
}: { url?: string; wrap?: (n: ReactNode) => ReactNode; opener?: CommentTaskOpener; setup?: (qc: QueryClient) => void } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  setup?.(qc);
  const router = createRouter({
    routeTree: createRootRoute({ component: () => wrap(<TaskComments taskId={TASK} opener={opener} />) }),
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
  markRead = vi.spyOn(endpoints, "markCommentsRead").mockResolvedValue({ taskId: TASK, readAt: new Date().toISOString(), notificationsRead: 0, summaries: [] });
  vi.spyOn(endpoints, "mentionCandidates").mockResolvedValue({
    users: [
      { id: 2, displayName: "Sam Lee", email: "sam@example.com", avatarUrl: null, accentColor: "#22c55e" },
      { id: 3, displayName: "Ana Silva", email: "ana@example.com", avatarUrl: null, accentColor: "#f97316" },
    ],
  });
  // The `!` picker's defaults: a top-level task and a sub-task whose parent title the row shows.
  vi.spyOn(endpoints, "referenceCandidates").mockResolvedValue({
    tasks: [
      { id: 20, title: "Ship it", parentId: null, parentTitle: null },
      { id: 21, title: "Fix login", parentId: TASK, parentTitle: "Launch week" },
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
    // Each line break ends the line with a gap after it.
    const text = items[0]!.querySelector("[data-comment-text]")!;
    expect(text.querySelector("[data-line-gap]")?.nextSibling?.textContent).toMatch(/^thanks/);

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

  it("renders a comment as Markdown, with code, lists and chips inside them", async () => {
    vi.spyOn(endpoints, "taskComments").mockResolvedValue(
      page([
        comment(1, {
          body: "**Heads up** @[user:3], run `npm test`:\n\n```\nconst a = @[user:3];\n```\n\n- first\n- ask @[user:3]",
          mentions: [{ userId: 3, name: "Ana Silva" }],
        }),
      ]),
    );
    await show();
    const text = document.querySelector("[data-comment-text]")!;
    expect(text.querySelector("strong")?.textContent).toBe("Heads up");
    expect(text.querySelector(":not(pre) > code")?.textContent).toBe("npm test");
    // A fenced block keeps its text as written, tokens included.
    expect(text.querySelector("pre code")?.textContent).toBe("const a = @[user:3];");
    expect([...text.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["first", "ask @Ana Silva"]);
    expect(text.querySelectorAll("[data-mention='3']")).toHaveLength(2);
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
      threadCommentCount: 1,
    }));
    const del = vi.spyOn(endpoints, "deleteComment").mockImplementation(async (id) => ({
      comment: comment(id, { body: "", deletedAt: new Date().toISOString() }),
      commentCount: 0,
      threadCommentCount: 0,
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

describe("merged thread", () => {
  it("chips a rolled-up sub-task comment with its title after the author, and not the parent's own", async () => {
    vi.spyOn(endpoints, "taskComments").mockResolvedValue(
      page([comment(1), comment(2, { taskId: 21 }), comment(3, { taskId: 23 })], {
        commentCount: 3,
        threadTasks: [{ id: 21, title: "Fix login" }, { id: 22, title: "Old survey" }],
      }),
    );
    await show({ opener: () => () => {} });
    expect(screen.getByRole("button", { name: /^Comments/ }).textContent).toBe("Comments· 3");
    const items = within(screen.getByRole("list", { name: "Comments" })).getAllByRole("listitem");

    // The parent's own comment carries no chip.
    expect(items[0]!.querySelector("[data-comment-source]")).toBeNull();

    const chip = items[1]!.querySelector("[data-comment-source]")!;
    expect(chip.textContent).toBe("Fix login");
    // Just after the author's name.
    expect(chip.previousElementSibling?.textContent).toBe("Sam Lee");
    expect(chip.getAttribute("title")).toBe("Open sub-task “Fix login”");

    // A task the page didn't list gets no chip at all: no stale title, only the convenience is lost.
    expect(items[2]!.querySelector("[data-comment-source]")).toBeNull();
  });

  it("opens the sub-task's sheet from its chip, and shows plain text when the task isn't in the loaded lists", async () => {    vi.spyOn(endpoints, "taskComments").mockResolvedValue(
      page([comment(2, { taskId: 21 }), comment(3, { taskId: 22 })], {
        threadTasks: [
          { id: 21, title: "Fix login" },
          { id: 22, title: "Old survey" },
        ],
      }),
    );
    const open21 = vi.fn();
    await show({ opener: (id) => (id === 21 ? () => open21() : null) });
    const items = within(screen.getByRole("list", { name: "Comments" })).getAllByRole("listitem");

    fireEvent.click(items[0]!.querySelector("[data-comment-source]")!);
    expect(open21).toHaveBeenCalledTimes(1);

    const plain = items[1]!.querySelector("[data-comment-source]")!;
    expect(plain.tagName).toBe("SPAN");
    expect(plain.textContent).toBe("Old survey");
    expect(plain.getAttribute("title")).toBe("Sub-task “Old survey”");
  });

  it("renders reference chips: available ones open the task, archived ones are struck through, unavailable ones are plain", async () => {
    vi.spyOn(endpoints, "taskComments").mockResolvedValue(
      page([
        comment(1, {
          body: "See ![task:20], dropped !![task:21], gone ![task:99]", // the middle one in the older form
          references: [
            { taskId: 20, title: "Ship it", archived: false, available: true },
            { taskId: 21, title: "Old survey", archived: true, available: true },
            { taskId: 99, title: "", archived: false, available: false },
          ],
        }),
      ]),
    );
    const opened: number[] = [];
    await show({ opener: (id) => () => opened.push(id) });
    const item = within(screen.getByRole("list", { name: "Comments" })).getAllByRole("listitem")[0]!;

    const live = item.querySelector("[data-reference='20']")!;
    expect(live.textContent).toBe("!Ship it");
    fireEvent.click(live);
    expect(opened).toEqual([20]);

    const archived = item.querySelector("[data-reference='21']")!;
    expect(archived.textContent).toBe("!Old survey");
    expect(archived.getAttribute("class")).toContain("line-through");
    fireEvent.click(archived);
    expect(opened).toEqual([20, 21]);

    const gone = item.querySelector("[data-reference='unavailable']")!;
    expect(gone.textContent).toBe("!Unavailable task");
    expect(gone.tagName).toBe("SPAN");
    expect(within(item).queryAllByRole("button")).toHaveLength(2); // only the two available chips link
  });

  it("round-trips references when editing: chosen titles re-store as tokens, unavailable ones keep theirs", async () => {
    const references = [
      { taskId: 20, title: "Ship it", archived: false, available: true },
      { taskId: 99, title: "", archived: false, available: false },
    ];
    vi.spyOn(endpoints, "taskComments").mockResolvedValue(
      page([comment(5, { body: "Blocked by !![task:20], gone !![task:99]", references, canEdit: true })]),
    );
    const edit = vi.spyOn(endpoints, "editComment").mockImplementation(async (id, body) => ({
      comment: comment(id, { body, references, editedAt: new Date().toISOString(), canEdit: true }),
      commentCount: 1,
      threadCommentCount: 1,
    }));
    await show();

    fireEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    const box = screen.getByRole("textbox", { name: "Edit comment" }) as HTMLTextAreaElement;
    // The available title becomes editable text; the unavailable one keeps its raw token, because
    // its title can't be re-chosen from the picker and the token must survive the edit.
    // The older !! tokens read in the current form.
    expect(box.value).toBe("Blocked by !Ship it, gone ![task:99]");
    const tints = [...box.parentElement!.querySelectorAll("[data-highlight]")].map((el) => [el.getAttribute("data-highlight"), el.textContent]);
    expect(tints).toEqual([
      ["reference", "!Ship it"],
      ["unavailable", "![task:99]"],
    ]);

    // Saving untouched text re-stores the same references (in the current form), so it counts as
    // "no edit" and never PATCHes.
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Edit comment" })).toBeNull());
    expect(edit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    const box2 = screen.getByRole("textbox", { name: "Edit comment" }) as HTMLTextAreaElement;
    fireEvent.change(box2, { target: { value: "Blocked by !Ship it, gone ![task:99] now", selectionStart: 40 } });
    fireEvent.keyDown(box2, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(edit).toHaveBeenCalledWith(5, "Blocked by ![task:20], gone ![task:99] now"));
    await screen.findByText("(edited)");
  });

  it("patches every card in the read result's summaries, keeping the parent's dot when others stay unread", async () => {
    vi.spyOn(endpoints, "taskComments").mockResolvedValue(page([comment(1)]));
    const read = vi.spyOn(endpoints, "markCommentsRead");
    read.mockResolvedValue({
      taskId: TASK,
      readAt: new Date().toISOString(),
      notificationsRead: 2,
      summaries: [
        { taskId: TASK, hasUnreadComments: true }, // another sub-task is still unread: the parent dots on
        { taskId: 21, hasUnreadComments: false },
        { taskId: 22, hasUnreadComments: false },
      ],
    });
    const { qc } = await show({
      setup: (client) =>
        client.setQueryData(["phases", 7], {
          tasks: [
            { id: TASK, hasUnreadComments: true },
            { id: 21, hasUnreadComments: true },
            { id: 22, hasUnreadComments: true },
          ],
        }),
    });
    await waitFor(() =>
      expect(qc.getQueryData(["phases", 7])).toEqual({
        tasks: [
          { id: TASK, hasUnreadComments: true },
          { id: 21, hasUnreadComments: false },
          { id: 22, hasUnreadComments: false },
        ],
      }),
    );
    expect(read).toHaveBeenCalledWith(TASK); // the sheet's task; the server cascades to the thread
  });
});

describe("composer", () => {
  beforeEach(() => {
    vi.spyOn(endpoints, "taskComments").mockResolvedValue(page([]));
  });

  it("posts with Cmd+Enter and Ctrl+Enter, adding the comment and clearing the box, without reaching the sheet's form", async () => {
    let next = 100;
    const post = vi
      .spyOn(endpoints, "postComment")
      .mockImplementation(async (_task, body) => ({ comment: comment(next++, { body, author: { ...sam, id: 1, name: "Me" } }), commentCount: next - 100, threadCommentCount: next - 100 }));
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
    const post = vi.spyOn(endpoints, "postComment").mockResolvedValue({ comment: comment(7, { body: "Hey" }), commentCount: 1, threadCommentCount: 1 });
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
    const post = vi.spyOn(endpoints, "postComment").mockResolvedValue({ comment: comment(8), commentCount: 1, threadCommentCount: 1 });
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

  it("opens the reference picker at a ! that starts a word, never at one ending a word, filters and picks, and posts the token", async () => {
    const post = vi.spyOn(endpoints, "postComment").mockResolvedValue({ comment: comment(8), commentCount: 1, threadCommentCount: 1 });
    await show();
    const box = screen.getByRole("textbox", { name: "Add a comment" }) as HTMLTextAreaElement;
    await waitFor(() => expect(box.getAttribute("placeholder")).toMatch(/! to link a task/));

    fireEvent.change(box, { target: { value: "Great!", selectionStart: 6 } });
    expect(screen.queryByRole("listbox")).toBeNull(); // a "!" ending a word is prose
    fireEvent.change(box, { target: { value: "Blocked by !!", selectionStart: 13 } });
    expect(screen.queryByRole("listbox")).toBeNull(); // nor does a doubled "!"
    fireEvent.change(box, { target: { value: "Blocked by !", selectionStart: 12 } });
    const list = screen.getByRole("listbox", { name: "Link a task" });
    const labels = (options: HTMLElement[]) => options.map((o) => o.querySelector(".truncate")!.textContent);
    expect(labels(within(list).getAllByRole("option"))).toEqual(["Fix login", "Ship it"]);
    // The sub-task row shows its parent's title beneath it, the way the mention row shows the email.
    expect(within(list).getAllByRole("option")[0]!.textContent).toContain("Launch week");

    // Filtered as you type, picked with Enter.
    fireEvent.change(box, { target: { value: "Blocked by !ship", selectionStart: 16 } });
    expect(labels(within(screen.getByRole("listbox")).getAllByRole("option"))).toEqual(["Ship it"]);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("Blocked by !Ship it ");
    expect(screen.queryByRole("listbox")).toBeNull();

    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(post).toHaveBeenCalledWith(TASK, "Blocked by ![task:20]"));
  });

  it("keeps the mention picker working alongside the reference picker in one comment", async () => {
    const post = vi.spyOn(endpoints, "postComment").mockResolvedValue({ comment: comment(9), commentCount: 1, threadCommentCount: 1 });
    await show();
    const box = screen.getByRole("textbox", { name: "Add a comment" }) as HTMLTextAreaElement;

    fireEvent.change(box, { target: { value: "@", selectionStart: 1 } });
    expect(screen.getByRole("listbox", { name: "Mention someone" }).textContent).toContain("Sam Lee");
    fireEvent.keyDown(box, { key: "ArrowDown" }); // past Ana, the first row
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("@Sam Lee ");

    // A "!" typed on after a picked mention opens the reference picker, not the mention one.
    fireEvent.change(box, { target: { value: "@Sam Lee, see !", selectionStart: 15 } });
    const list = screen.getByRole("listbox", { name: "Link a task" });
    // The arrows move through it too: down to "Ship it", Enter picks.
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(within(list).getAllByRole("option")[1]!.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("@Sam Lee, see !Ship it ");
    // Both picks are tinted in the box like the chips they become; the rest of the text isn't.
    const layer = box.parentElement!.querySelector("[data-composer-highlight]")!;
    expect(layer.getAttribute("aria-hidden")).toBe("true");
    expect(layer.textContent).toBe("@Sam Lee, see !Ship it \u200b");
    const tints = [...layer.querySelectorAll("[data-highlight]")].map((el) => [el.getAttribute("data-highlight"), el.textContent]);
    expect(tints).toEqual([
      ["mention", "@Sam Lee"],
      ["reference", "!Ship it"],
    ]);
    // Editing a picked name by hand leaves plain text, untinted, as it would be stored.
    fireEvent.change(box, { target: { value: "@Sam Le, see !Ship it ", selectionStart: 6 } });
    expect([...layer.querySelectorAll("[data-highlight]")].map((el) => el.getAttribute("data-highlight"))).toEqual(["reference"]);
    fireEvent.change(box, { target: { value: "@Sam Lee, see !Ship it ", selectionStart: 23 } });

    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(post).toHaveBeenCalledWith(TASK, "@[user:2], see ![task:20]"));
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

  it("shows no picker when nobody can be mentioned (Personal Board)", async () => {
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

      // The card's comment line clicked again while the sheet is already at this comment: the URL
      // stays the same, but the jump lights it again.
      act(() => useUiStore.getState().bumpSheetJump());
      await waitFor(() => expect(item.hasAttribute("data-highlighted")).toBe(true));
      await act(async () => {
        vi.advanceTimersByTime(3000);
      });
      expect(item.hasAttribute("data-highlighted")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

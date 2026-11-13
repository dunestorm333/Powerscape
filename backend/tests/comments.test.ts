import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  COMMENT_MAX_LENGTH,
  mentionToken,
  type BacklogDTO,
  type CommentReadResultDTO,
  type MentionCandidateListDTO,
  type NotificationListDTO,
  type PhaseListDTO,
  type PinnedTaskDTO,
  type ProjectDetailDTO,
  type TaskCommentPageDTO,
  type TaskCommentResultDTO,
  type TaskDTO,
} from "@powerscape/shared";
import { notificationMailSettled } from "../src/services/notificationService.js";
import { as, callTool, createApiKey, createProject, createUser, setup, toolOk, type TestContext } from "./helpers.js";

/** Phase 6.17: task comments, mentions, unread markers and their MCP tools. */

type U = { cookie: string; id: number };
let ctx: TestContext;
let pid: number;
let general: number;
let ada: U; // the bootstrap system admin, Alpha's owner
let sam: U, vic: U, pat: U, sue: U, out: U;

const req = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, cookie: string, payload?: unknown) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });

async function ok<T>(res: Promise<{ statusCode: number; body: string; json: () => unknown }>): Promise<T> {
  const r = await res;
  if (r.statusCode >= 300) throw new Error(`${r.statusCode}: ${r.body}`);
  return r.json() as T;
}

async function mkTask(title = "Build", extra: Record<string, unknown> = {}, projectId = pid, phaseId = general): Promise<TaskDTO> {
  return (await ok<{ task: TaskDTO }>(req("POST", `/api/projects/${projectId}/tasks`, ctx.admin, { phaseId, title, ...extra }))).task;
}
const post = (taskId: number, body: string, cookie = ctx.admin) => req("POST", `/api/tasks/${taskId}/comments`, cookie, { body });
const postOk = (taskId: number, body: string, cookie = ctx.admin) => ok<TaskCommentResultDTO>(post(taskId, body, cookie));
const list = (taskId: number, cookie = ctx.admin, query = "") => ok<TaskCommentPageDTO>(req("GET", `/api/tasks/${taskId}/comments${query}`, cookie));
const getTask = (taskId: number, cookie: string) => ok<TaskDTO>(req("GET", `/api/tasks/${taskId}`, cookie));
const markRead = (taskId: number, cookie: string) => ok<CommentReadResultDTO>(req("POST", `/api/tasks/${taskId}/comments/read`, cookie));
const candidates = async (taskId: number, cookie = ctx.admin) =>
  (await ok<MentionCandidateListDTO>(req("GET", `/api/tasks/${taskId}/comments/mention-candidates`, cookie))).users.map((u) => u.id).sort((a, b) => a - b);
const inbox = async (user: U) => (await ok<NotificationListDTO>(req("GET", "/api/notifications", user.cookie))).notifications;
const mentionsIn = async (user: U) => (await inbox(user)).filter((n) => n.type === "comment_mention");
const patchMe = (cookie: string, payload: object) => req("PATCH", "/api/auth/me", cookie, payload);
const mailTo = async () => {
  await notificationMailSettled();
  return ctx.mail.sent.map((m) => m.to);
};
const ids = (...users: U[]) => users.map((u) => u.id).sort((a, b) => a - b);

beforeEach(async () => {
  ctx = await setup();
  ada = { cookie: ctx.admin, id: 1 };
  pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
  general = (await ok<PhaseListDTO>(req("GET", `/api/projects/${pid}/phases`, ctx.admin))).phases[0]!.id;
  sam = await createUser(ctx, "sam@example.com");
  vic = await createUser(ctx, "vic@example.com");
  pat = await createUser(ctx, "pat@example.com");
  sue = await createUser(ctx, "sue@example.com");
  out = await createUser(ctx, "out@example.com");
  await ok(req("POST", `/api/projects/${pid}/members`, ctx.admin, { userId: sam.id, role: "editor" }));
  await ok(req("POST", `/api/projects/${pid}/members`, ctx.admin, { userId: vic.id, role: "viewer" }));
  await ok(req("POST", `/api/projects/${pid}/members`, ctx.admin, { userId: pat.id, role: "admin" }));
  await ok(req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: sue.id, role: "notify" }));
  ctx.mail.sent.length = 0;
});
afterEach(async () => {
  await ctx.app.close();
});

describe("posting and listing", () => {
  it("posts plain text with its line breaks and lists the latest 30 oldest first, then older ones", async () => {
    const task = await mkTask();
    const first = await postOk(task.id, "  Line one\r\nLine two\n\n");
    expect(first.comment).toMatchObject({
      taskId: task.id,
      body: "Line one\nLine two",
      author: { id: ada.id, name: "Ada Admin" },
      editedAt: null,
      deletedAt: null,
      viaKey: null,
      canEdit: true,
      canDelete: true,
    });
    expect(first.commentCount).toBe(1);
    for (let i = 2; i <= 35; i++) await postOk(task.id, `Comment ${i}`, i % 2 ? ctx.admin : sam.cookie);

    const latest = await list(task.id);
    expect(latest.comments).toHaveLength(30);
    expect(latest.comments.map((c) => c.body)).toEqual(Array.from({ length: 30 }, (_, i) => `Comment ${i + 6}`));
    expect(latest).toMatchObject({ commentCount: 35, total: 35, hasOlder: true, nextBefore: latest.comments[0]!.id, canComment: true });

    const older = await list(task.id, ctx.admin, `?before=${latest.nextBefore}`);
    expect(older.comments.map((c) => c.body)).toEqual(["Line one\nLine two", "Comment 2", "Comment 3", "Comment 4", "Comment 5"]);
    expect(older).toMatchObject({ hasOlder: false, nextBefore: null });
    // Viewers and subscribers read and post too: a comment doesn't change the task.
    expect((await post(task.id, "From a viewer", vic.cookie)).statusCode).toBe(201);
    expect((await post(task.id, "From a subscriber", sue.cookie)).statusCode).toBe(201);
    expect((await list(task.id, sue.cookie)).commentCount).toBe(37);
  });

  it("keeps a sub-task's comments on the sub-task", async () => {
    const parent = await mkTask();
    const sub = await mkTask("Sub", { parentId: parent.id });
    await postOk(sub.id, "On the sub-task");
    expect((await list(sub.id)).comments.map((c) => c.body)).toEqual(["On the sub-task"]);
    expect((await list(parent.id)).comments).toEqual([]);
  });

  it("allows up to 5,000 characters, counting a mention as one, and nothing empty", async () => {
    const task = await mkTask();
    expect((await post(task.id, "x".repeat(COMMENT_MAX_LENGTH))).statusCode).toBe(201);
    const tooLong = await post(task.id, "x".repeat(COMMENT_MAX_LENGTH + 1));
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json().error).toBe("A comment can be at most 5,000 characters");
    expect((await post(task.id, `${"x".repeat(COMMENT_MAX_LENGTH - 1)}${mentionToken(sam.id)}`)).statusCode).toBe(201);
    expect((await post(task.id, " \n ")).statusCode).toBe(400);
    expect((await req("POST", `/api/tasks/${task.id}/comments`, ctx.admin, { body: "x", extra: 1 })).statusCode).toBe(400);
  });

  it("matches reading the task: someone who can't see it gets 404, and no one sees My board's but its owner", async () => {
    const task = await mkTask();
    const c = await postOk(task.id, "Hello");
    expect((await req("GET", `/api/tasks/${task.id}/comments`, out.cookie)).statusCode).toBe(404);
    expect((await post(task.id, "Hi", out.cookie)).statusCode).toBe(404);
    expect((await req("GET", `/api/tasks/${task.id}/comments/mention-candidates`, out.cookie)).statusCode).toBe(404);
    expect((await req("POST", `/api/tasks/${task.id}/comments/read`, out.cookie)).statusCode).toBe(404);
    expect((await req("PATCH", `/api/comments/${c.comment.id}`, out.cookie, { body: "x" })).statusCode).toBe(404);
    expect((await req("DELETE", `/api/comments/${c.comment.id}`, out.cookie)).statusCode).toBe(404);
    expect((await req("GET", "/api/tasks/999999/comments", ctx.admin)).statusCode).toBe(404);
    expect((await req("PATCH", "/api/comments/999999", ctx.admin, { body: "x" })).statusCode).toBe(404);

    const board = await ok<ProjectDetailDTO>(req("GET", "/api/personal-project", sam.cookie));
    const column = (await ok<PhaseListDTO>(req("GET", `/api/projects/${board.project.id}/phases`, sam.cookie))).phases[0]!.id;
    const mine = (await ok<{ task: TaskDTO }>(req("POST", `/api/projects/${board.project.id}/tasks`, sam.cookie, { phaseId: column, title: "Private" }))).task;
    expect((await post(mine.id, "Note to self", sam.cookie)).statusCode).toBe(201);
    expect((await req("GET", `/api/tasks/${mine.id}/comments`, ctx.admin)).statusCode).toBe(404);
  });
});

describe("mention picker", () => {
  it("offers the project's members and the task's effective subscribers, never you or anyone else", async () => {
    const task = await mkTask();
    expect(await candidates(task.id)).toEqual(ids(sam, vic, pat, sue));
    expect(await candidates(task.id, sam.cookie)).toEqual(ids(ada, vic, pat, sue));
    // A task excluding an inherited subscriber doesn't offer them; deactivated users aren't offered.
    await ok(req("POST", `/api/tasks/${task.id}/subscribers`, ctx.admin, { userId: sue.id, isExcluded: true }));
    await ctx.db`UPDATE users SET is_active = false WHERE id = ${vic.id}`;
    expect(await candidates(task.id)).toEqual(ids(sam, pat));
    const first = (await ok<MentionCandidateListDTO>(req("GET", `/api/tasks/${task.id}/comments/mention-candidates`, ctx.admin))).users[0]!;
    expect(first).toEqual({ id: pat.id, displayName: "pat", email: "pat@example.com", avatarUrl: null, accentColor: expect.any(String) });
  });

  it("offers every active user for a backlog task, and nobody on My board", async () => {
    const backlogTask = await ok<TaskDTO>(req("POST", "/api/backlog/tasks", sam.cookie, { title: "Idea" }));
    expect(await candidates(backlogTask.id, sam.cookie)).toEqual(ids(ada, vic, pat, sue, out));
    const board = await ok<ProjectDetailDTO>(req("GET", "/api/personal-project", sam.cookie));
    const column = (await ok<PhaseListDTO>(req("GET", `/api/projects/${board.project.id}/phases`, sam.cookie))).phases[0]!.id;
    const mine = (await ok<{ task: TaskDTO }>(req("POST", `/api/projects/${board.project.id}/tasks`, sam.cookie, { phaseId: column, title: "Private" }))).task;
    expect(await candidates(mine.id, sam.cookie)).toEqual([]);
    // A mention of someone else on My board is kept as plain text, and tells nobody.
    const c = await postOk(mine.id, `ping ${mentionToken(ada.id)}`, sam.cookie);
    expect(c.comment.body).toBe("ping @Ada Admin");
    expect(await mentionsIn(ada)).toEqual([]);
  });
});

describe("mention notifications", () => {
  it("tell only the people mentioned, never the author, linking to the comment", async () => {
    const task = await mkTask();
    const c = await postOk(task.id, `${mentionToken(sam.id)} can you check? ${mentionToken(ada.id)} ${mentionToken(out.id)}\nMore detail`);
    // Someone who can't see the task isn't mentioned: their token becomes their name.
    expect(c.comment.body).toBe(`${mentionToken(sam.id)} can you check? ${mentionToken(ada.id)} @out\nMore detail`);
    expect(c.comment.mentions).toEqual([
      { userId: sam.id, name: "sam" },
      { userId: ada.id, name: "Ada Admin" },
    ]);
    const [n] = await mentionsIn(sam);
    expect(n).toMatchObject({
      entityType: "task",
      entityId: task.id,
      readAt: null,
      payload: { projectId: pid, taskId: task.id, taskTitle: "Build", commentId: c.comment.id, authorName: "Ada Admin", excerpt: "@sam can you check? @Ada Admin @out" },
    });
    expect(await mentionsIn(ada)).toEqual([]);
    expect(await mentionsIn(vic)).toEqual([]);
    expect(await mentionsIn(out)).toEqual([]);
    expect(await mailTo()).toEqual(["sam@example.com"]);
    const mail = ctx.mail.sent[0]!;
    expect(mail.subject).toContain("Ada Admin mentioned you on “Build”");
    expect(mail.text).toContain(`http://localhost:8080/projects/${pid}/tasks/${task.id}?comment=${c.comment.id}`);
  });

  it("honour the In-app and Email switches and the master email switch", async () => {
    const task = await mkTask();
    await patchMe(sam.cookie, { notificationSettings: { commentMention: false } });
    await patchMe(vic.cookie, { notificationSettings: { commentMentionEmail: false } });
    await patchMe(pat.cookie, { emailNotifications: false });
    await postOk(task.id, `${mentionToken(sam.id)} ${mentionToken(vic.id)} ${mentionToken(pat.id)} ${mentionToken(sue.id)}`);
    expect(await mentionsIn(sam)).toEqual([]);
    expect(await mentionsIn(vic)).toHaveLength(1);
    expect(await mentionsIn(pat)).toHaveLength(1);
    expect(await mentionsIn(sue)).toHaveLength(1);
    expect((await mailTo()).sort()).toEqual(["sam@example.com", "sue@example.com"]);
  });

  it("on an edit, tell only the people the edit newly mentions", async () => {
    const task = await mkTask();
    const c = await postOk(task.id, `Hi ${mentionToken(sam.id)}`, vic.cookie);
    expect(await mentionsIn(sam)).toHaveLength(1);
    ctx.mail.sent.length = 0;
    const edited = await ok<TaskCommentResultDTO>(req("PATCH", `/api/comments/${c.comment.id}`, vic.cookie, { body: `Hi ${mentionToken(sam.id)} and ${mentionToken(pat.id)}` }));
    expect(edited.comment.editedAt).not.toBeNull();
    expect(await mentionsIn(sam)).toHaveLength(1);
    expect(await mentionsIn(pat)).toHaveLength(1);
    expect(await mailTo()).toEqual(["pat@example.com"]);
    // Dropping a mention and adding it back counts as new again; the same text again is no edit.
    await ok(req("PATCH", `/api/comments/${c.comment.id}`, vic.cookie, { body: "Hi all" }));
    await ok(req("PATCH", `/api/comments/${c.comment.id}`, vic.cookie, { body: `Hi ${mentionToken(sam.id)}` }));
    expect(await mentionsIn(sam)).toHaveLength(2);
    const same = await ok<TaskCommentResultDTO>(req("PATCH", `/api/comments/${c.comment.id}`, vic.cookie, { body: `Hi ${mentionToken(sam.id)}` }));
    expect(await mentionsIn(sam)).toHaveLength(2);
    expect(same.comment.body).toBe(`Hi ${mentionToken(sam.id)}`);
  });

  it("read a deleted user's mention as missing, for the client to show as a former member", async () => {
    const task = await mkTask();
    const c = await postOk(task.id, `cc ${mentionToken(sam.id)}`);
    await ctx.db`DELETE FROM project_members WHERE user_id = ${sam.id}`;
    await ctx.db`DELETE FROM notifications WHERE user_id = ${sam.id}`;
    await ctx.db`DELETE FROM sessions WHERE user_id = ${sam.id}`;
    await ctx.db`DELETE FROM users WHERE id = ${sam.id}`;
    const [listed] = (await list(task.id)).comments;
    expect(listed!.body).toBe(c.comment.body);
    expect(listed!.mentions).toEqual([]);
  });
});

describe("editing and deleting", () => {
  it("lets only the author edit", async () => {
    const task = await mkTask();
    const c = await postOk(task.id, "Mine", sam.cookie);
    expect((await req("PATCH", `/api/comments/${c.comment.id}`, ctx.admin, { body: "Admin's edit" })).statusCode).toBe(403);
    expect((await req("PATCH", `/api/comments/${c.comment.id}`, pat.cookie, { body: "x" })).statusCode).toBe(403);
    expect((await req("PATCH", `/api/comments/${c.comment.id}`, sam.cookie, { body: "" })).statusCode).toBe(400);
    const edited = await ok<TaskCommentResultDTO>(req("PATCH", `/api/comments/${c.comment.id}`, sam.cookie, { body: "Mine, edited" }));
    expect(edited.comment).toMatchObject({ body: "Mine, edited", editedAt: expect.any(String) });
    const asOther = (await list(task.id)).comments[0]!;
    expect(asOther).toMatchObject({ canEdit: false, canDelete: true }); // Ada is a system admin
    expect((await list(task.id, vic.cookie)).comments[0]).toMatchObject({ canEdit: false, canDelete: false });
  });

  it("lets the author, a project admin or a system admin delete, leaving a placeholder with no text", async () => {
    const task = await mkTask();
    const a = await postOk(task.id, `Hello ${mentionToken(vic.id)}`, sam.cookie);
    const b = await postOk(task.id, "Second", sam.cookie);
    const d = await postOk(task.id, "Third", sam.cookie);
    expect((await req("DELETE", `/api/comments/${a.comment.id}`, vic.cookie)).statusCode).toBe(403);
    expect((await req("DELETE", `/api/comments/${a.comment.id}`, sue.cookie)).statusCode).toBe(403);

    const gone = await ok<TaskCommentResultDTO>(req("DELETE", `/api/comments/${a.comment.id}`, sam.cookie));
    expect(gone.comment).toMatchObject({ body: "", mentions: [], deletedAt: expect.any(String), canEdit: false, canDelete: false });
    expect(gone.commentCount).toBe(2);
    expect((await req("DELETE", `/api/comments/${b.comment.id}`, pat.cookie)).statusCode).toBe(200);
    expect((await req("DELETE", `/api/comments/${d.comment.id}`, ctx.admin)).statusCode).toBe(200);
    // Placeholders keep their place; nothing already sent is taken back.
    const page = await list(task.id);
    expect(page.comments.map((c) => [c.body, c.deletedAt !== null])).toEqual([["", true], ["", true], ["", true]]);
    expect(page).toMatchObject({ commentCount: 0, total: 3 });
    expect(await mentionsIn(vic)).toHaveLength(1);
    const stored = await ctx.db`SELECT body FROM task_comments WHERE id = ${a.comment.id}`;
    expect(stored[0]!.body).toBe("");
    expect((await req("PATCH", `/api/comments/${a.comment.id}`, sam.cookie, { body: "Back" })).statusCode).toBe(409);
  });

  it("aren't in the activity log", async () => {
    const task = await mkTask();
    const before = await ctx.db`SELECT COUNT(*)::int AS n FROM audit_log`;
    const c = await postOk(task.id, "Hi");
    await ok(req("PATCH", `/api/comments/${c.comment.id}`, ctx.admin, { body: "Hi!" }));
    await ok(req("DELETE", `/api/comments/${c.comment.id}`, ctx.admin));
    expect(await ctx.db`SELECT COUNT(*)::int AS n FROM audit_log`).toEqual(before);
  });
});

describe("archived tasks", () => {
  it("keep their comments read only until the task is restored", async () => {
    const task = await mkTask();
    const sub = await mkTask("Sub", { parentId: task.id });
    const c = await postOk(task.id, "Before archiving", sam.cookie);
    await ok(req("POST", `/api/tasks/${task.id}/archive`, ctx.admin));
    const page = await list(task.id, sam.cookie);
    expect(page.canComment).toBe(false);
    expect(page.comments[0]).toMatchObject({ body: "Before archiving", canEdit: false, canDelete: false });
    expect((await post(task.id, "After", sam.cookie)).statusCode).toBe(409);
    expect((await post(sub.id, "After", sam.cookie)).statusCode).toBe(409);
    expect((await req("PATCH", `/api/comments/${c.comment.id}`, sam.cookie, { body: "x" })).statusCode).toBe(409);
    expect((await req("DELETE", `/api/comments/${c.comment.id}`, sam.cookie)).statusCode).toBe(409);
    await ok(req("POST", `/api/tasks/${task.id}/restore`, ctx.admin));
    expect((await list(task.id, sam.cookie)).canComment).toBe(true);
    expect((await post(task.id, "After", sam.cookie)).statusCode).toBe(201);
  });
});

describe("unread comments", () => {
  it("are per user, never your own, cleared by opening the sheet, with its mention notifications", async () => {
    const task = await mkTask();
    expect(await getTask(task.id, sam.cookie)).toMatchObject({ commentCount: 0, hasUnreadComments: false });
    const c = await postOk(task.id, `Look ${mentionToken(vic.id)}`, sam.cookie);
    expect(await getTask(task.id, sam.cookie)).toMatchObject({ commentCount: 1, hasUnreadComments: false });
    expect(await getTask(task.id, ctx.admin)).toMatchObject({ commentCount: 1, hasUnreadComments: true });
    expect(await getTask(task.id, vic.cookie)).toMatchObject({ commentCount: 1, hasUnreadComments: true });

    const read = await markRead(task.id, vic.cookie);
    expect(read).toMatchObject({ taskId: task.id, readAt: expect.any(String), notificationsRead: 1 });
    expect(await getTask(task.id, vic.cookie)).toMatchObject({ hasUnreadComments: false });
    expect((await mentionsIn(vic))[0]!.readAt).not.toBeNull();
    expect(await getTask(task.id, ctx.admin)).toMatchObject({ hasUnreadComments: true });

    // A new comment lights it up again; a deleted one doesn't count.
    // (Times moved apart, so the order doesn't hang on a millisecond.)
    await ctx.db`UPDATE task_comments SET created_at = created_at - interval '1 minute'`;
    await ctx.db`UPDATE task_comment_reads SET read_at = read_at - interval '1 second'`;
    const d = await postOk(task.id, "Again", sam.cookie);
    expect(await getTask(task.id, vic.cookie)).toMatchObject({ commentCount: 2, hasUnreadComments: true });
    await ok(req("DELETE", `/api/comments/${d.comment.id}`, sam.cookie));
    expect(await getTask(task.id, vic.cookie)).toMatchObject({ commentCount: 1, hasUnreadComments: false });
    expect(c.comment.id).toBeLessThan(d.comment.id);
  });

  it("show on every card list, and a sub-task's don't roll up to its parent", async () => {
    const task = await mkTask();
    const sub = await mkTask("Sub", { parentId: task.id });
    await postOk(sub.id, "On the sub-task", sam.cookie);
    const tasks = (await ok<PhaseListDTO>(req("GET", `/api/projects/${pid}/phases`, ctx.admin))).tasks;
    expect(tasks.find((t) => t.id === sub.id)).toMatchObject({ commentCount: 1, hasUnreadComments: true });
    expect(tasks.find((t) => t.id === task.id)).toMatchObject({ commentCount: 0, hasUnreadComments: false });
    const listed = await ok<TaskDTO[]>(req("GET", `/api/projects/${pid}/tasks`, ctx.admin));
    expect(listed.find((t) => t.id === sub.id)).toMatchObject({ hasUnreadComments: true });
    const all = await ok<TaskDTO[]>(req("GET", "/api/tasks", ctx.admin));
    expect(all.find((t) => t.id === sub.id)).toMatchObject({ hasUnreadComments: true });

    // The pinned dock.
    await ok(req("PATCH", `/api/tasks/${task.id}`, ctx.admin, { isPinned: true }));
    await postOk(task.id, "On the parent", sam.cookie);
    const pinned = await ok<PinnedTaskDTO[]>(req("GET", "/api/tasks/pinned", ctx.admin));
    expect(pinned.find((t) => t.id === task.id)).toMatchObject({ commentCount: 1, hasUnreadComments: true });

    // The backlog: every user sees it, from the moment their account exists.
    const idea = await ok<TaskDTO>(req("POST", "/api/backlog/tasks", sam.cookie, { title: "Idea" }));
    await postOk(idea.id, "Thoughts?", sam.cookie);
    const backlog = await ok<BacklogDTO>(req("GET", "/api/backlog", out.cookie));
    expect(backlog.tasks.find((t) => t.id === idea.id)).toMatchObject({ commentCount: 1, hasUnreadComments: true });
    expect((await ok<BacklogDTO>(req("GET", "/api/backlog", sam.cookie))).tasks[0]).toMatchObject({ hasUnreadComments: false });

    // Mutations return the same fields for the signed-in user.
    const patched = await ok<{ task: TaskDTO }>(req("PATCH", `/api/tasks/${sub.id}`, ctx.admin, { title: "Sub 2" }));
    expect(patched.task).toMatchObject({ commentCount: 1, hasUnreadComments: true });
  });

  it("count comments written before you could see the task as read", async () => {
    const task = await mkTask();
    await postOk(task.id, "Before Tia joined", sam.cookie);
    const tia = await createUser(ctx, "tia@example.com");
    const una = await createUser(ctx, "una@example.com");
    await ctx.db`UPDATE task_comments SET created_at = created_at - interval '1 minute'`;
    await ok(req("POST", `/api/projects/${pid}/members`, ctx.admin, { userId: tia.id, role: "viewer" }));
    await ok(req("POST", `/api/projects/${pid}/subscribers`, ctx.admin, { userId: una.id, role: "cc" }));
    expect(await getTask(task.id, tia.cookie)).toMatchObject({ commentCount: 1, hasUnreadComments: false });
    expect(await getTask(task.id, una.cookie)).toMatchObject({ commentCount: 1, hasUnreadComments: false });
    // Comments after they joined are unread.
    await ctx.db`UPDATE project_members SET created_at = created_at - interval '1 second' WHERE user_id = ${tia.id}`;
    await ctx.db`UPDATE subscribers SET created_at = created_at - interval '1 second' WHERE user_id = ${una.id}`;
    await postOk(task.id, "After", sam.cookie);
    expect(await getTask(task.id, tia.cookie)).toMatchObject({ commentCount: 2, hasUnreadComments: true });
    expect(await getTask(task.id, una.cookie)).toMatchObject({ commentCount: 2, hasUnreadComments: true });
  });
});

describe("MCP", () => {
  it("lists a task's comments and posts one with mentions, marked with its key", async () => {
    const task = await mkTask();
    const key = await createApiKey(ctx, sam.cookie, { name: "Claude desktop" });
    for (let i = 1; i <= 3; i++) await postOk(task.id, `Comment ${i}`);
    const added = await toolOk(ctx, key, "add_task_comment", { taskId: task.id, body: "Done on my side", mentions: [vic.id] });
    expect(added.comment).toMatchObject({ author: { id: sam.id, name: "sam" }, text: "@vic Done on my side", mentions: [{ id: vic.id, name: "vic" }], viaKey: "Claude desktop" });
    expect(added.commentCount).toBe(4);
    // Needs no approval although Ada owns the task, and notifies the mentioned.
    expect(added.approvalRequired).toBeUndefined();
    expect(await mentionsIn(vic)).toHaveLength(1);
    expect((await list(task.id)).comments.at(-1)).toMatchObject({ viaKey: "Claude desktop", body: `${mentionToken(vic.id)} Done on my side` });

    const page = await toolOk(ctx, key, "list_task_comments", { taskId: task.id, limit: 2 });
    expect(page.comments.map((c: { text: string }) => c.text)).toEqual(["Comment 3", "@vic Done on my side"]);
    expect(page).toMatchObject({ commentCount: 4, total: 4, nextCursor: expect.any(String), readOnly: false });
    const older = await toolOk(ctx, key, "list_task_comments", { taskId: task.id, before: page.nextCursor });
    expect(older.comments.map((c: { text: string }) => c.text)).toEqual(["Comment 1", "Comment 2"]);
    expect(older.nextCursor).toBeNull();
  });

  it("refuses what the app refuses: mentions of people who can't see the task, read-only keys, tasks out of reach", async () => {
    const task = await mkTask();
    const key = await createApiKey(ctx, sam.cookie);
    const outsiderMention = await callTool(ctx, key, "add_task_comment", { taskId: task.id, body: "Hi", mentions: [out.id] });
    expect(outsiderMention.isError).toBe(true);
    expect(outsiderMention.content[0]!.text).toContain("Only people who can see this task can be mentioned");
    const readOnly = await createApiKey(ctx, sam.cookie, { name: "Reader", readOnly: true });
    expect((await callTool(ctx, readOnly, "add_task_comment", { taskId: task.id, body: "Hi" })).isError).toBe(true);
    expect((await toolOk(ctx, readOnly, "list_task_comments", { taskId: task.id })).comments).toEqual([]);
    const outsider = await createApiKey(ctx, out.cookie);
    const refused = await callTool(ctx, outsider, "list_task_comments", { taskId: task.id });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain("Project not found");
    expect((await callTool(ctx, outsider, "add_task_comment", { taskId: task.id, body: "Hi" })).isError).toBe(true);
    expect((await callTool(ctx, key, "add_task_comment", { taskId: task.id, body: "x".repeat(COMMENT_MAX_LENGTH + 1) })).isError).toBe(true);
    expect(await ctx.db`SELECT id FROM task_comments`).toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  COMMENT_MAX_LENGTH,
  mentionToken,
  referenceToken,
  type BacklogDTO,
  type CommentReadResultDTO,
  type MentionCandidateListDTO,
  type NotificationListDTO,
  type PhaseListDTO,
  type PinnedTaskDTO,
  type ProjectDetailDTO,
  type ReferenceCandidateListDTO,
  type TaskCommentPageDTO,
  type TaskCommentResultDTO,
  type TaskDTO,
} from "@powerscape/shared";
import { notificationMailSettled } from "../src/services/notificationService.js";
import { as, callTool, createApiKey, createProject, createOutsider, createUser, setup, toolOk, type TestContext } from "./helpers.js";

/** Task comments, mentions, unread markers and their MCP tools. */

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
const refCandidates = (taskId: number, cookie = ctx.admin) =>
  ok<ReferenceCandidateListDTO>(req("GET", `/api/tasks/${taskId}/reference-candidates`, cookie));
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
  out = await createOutsider(ctx, "out@example.com");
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
    // Viewers (a subscriber with no project role included) read comments but can't post them.
    expect((await list(task.id, vic.cookie)).canComment).toBe(false);
    expect((await post(task.id, "From a viewer", vic.cookie)).statusCode).toBe(403);
    expect((await post(task.id, "From a subscriber", sue.cookie)).statusCode).toBe(403);
    expect((await list(task.id, sue.cookie)).commentCount).toBe(35);
  });

  it("shows a sub-task's comments on its parent too, and only its own on the sub-task", async () => {
    const parent = await mkTask();
    const sub = await mkTask("Sub", { parentId: parent.id });
    await postOk(sub.id, "On the sub-task");
    expect((await list(sub.id)).comments.map((c) => c.body)).toEqual(["On the sub-task"]);
    const page = await list(parent.id);
    expect(page.comments.map((c) => [c.taskId, c.body])).toEqual([[sub.id, "On the sub-task"]]);
    expect(page).toMatchObject({ commentCount: 1, total: 1, threadTasks: [{ id: sub.id, title: "Sub" }] });
    expect((await list(sub.id)).threadTasks).toEqual([]);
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

  it("matches reading the task: someone who can't see it gets 404, and no one sees Personal Board's but its owner", async () => {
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
  it("offers everyone in the task's workspace, never you or anyone outside it", async () => {
    const task = await mkTask();
    expect(await candidates(task.id)).toEqual(ids(sam, vic, pat, sue));
    expect(await candidates(task.id, sam.cookie)).toEqual(ids(ada, vic, pat, sue));
    // A subscriber excluded from the task still sees it, so is still offered; deactivated users aren't.
    await ok(req("POST", `/api/tasks/${task.id}/subscribers`, ctx.admin, { userId: sue.id, isExcluded: true }));
    await ctx.db`UPDATE users SET is_active = false WHERE id = ${vic.id}`;
    expect(await candidates(task.id)).toEqual(ids(sam, pat, sue));
    const first = (await ok<MentionCandidateListDTO>(req("GET", `/api/tasks/${task.id}/comments/mention-candidates`, ctx.admin))).users[0]!;
    expect(first).toEqual({ id: pat.id, displayName: "pat", email: "pat@example.com", avatarUrl: null, accentColor: expect.any(String) });
  });

  it("offers everyone in the workspace for a backlog task, and nobody on the Personal Board", async () => {
    const backlogTask = await ok<TaskDTO>(req("POST", "/api/backlog/tasks", sam.cookie, { title: "Idea" }));
    expect(await candidates(backlogTask.id, sam.cookie)).toEqual(ids(ada, vic, pat, sue));
    const board = await ok<ProjectDetailDTO>(req("GET", "/api/personal-project", sam.cookie));
    const column = (await ok<PhaseListDTO>(req("GET", `/api/projects/${board.project.id}/phases`, sam.cookie))).phases[0]!.id;
    const mine = (await ok<{ task: TaskDTO }>(req("POST", `/api/projects/${board.project.id}/tasks`, sam.cookie, { phaseId: column, title: "Private" }))).task;
    expect(await candidates(mine.id, sam.cookie)).toEqual([]);
    // A mention of someone else on the Personal Board is kept as plain text, and tells nobody.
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

  it("honour the In-app and Email switches", async () => {
    const task = await mkTask();
    await patchMe(sam.cookie, { notificationSettings: { commentMention: false } });
    await patchMe(vic.cookie, { notificationSettings: { commentMentionEmail: false } });
    await patchMe(pat.cookie, { notificationSettings: { commentMentionEmail: false } });
    await postOk(task.id, `${mentionToken(sam.id)} ${mentionToken(vic.id)} ${mentionToken(pat.id)} ${mentionToken(sue.id)}`);
    expect(await mentionsIn(sam)).toEqual([]);
    expect(await mentionsIn(vic)).toHaveLength(1);
    expect(await mentionsIn(pat)).toHaveLength(1);
    expect(await mentionsIn(sue)).toHaveLength(1);
    expect((await mailTo()).sort()).toEqual(["sam@example.com", "sue@example.com"]);
  });

  it("on an edit, tell only the people the edit newly mentions", async () => {
    const task = await mkTask();
    const c = await postOk(task.id, `Hi ${mentionToken(sam.id)}`, ctx.admin);
    expect(await mentionsIn(sam)).toHaveLength(1);
    ctx.mail.sent.length = 0;
    const edited = await ok<TaskCommentResultDTO>(req("PATCH", `/api/comments/${c.comment.id}`, ctx.admin, { body: `Hi ${mentionToken(sam.id)} and ${mentionToken(pat.id)}` }));
    expect(edited.comment.editedAt).not.toBeNull();
    expect(await mentionsIn(sam)).toHaveLength(1);
    expect(await mentionsIn(pat)).toHaveLength(1);
    expect(await mailTo()).toEqual(["pat@example.com"]);
    // Dropping a mention and adding it back counts as new again; the same text again is no edit.
    await ok(req("PATCH", `/api/comments/${c.comment.id}`, ctx.admin, { body: "Hi all" }));
    await ok(req("PATCH", `/api/comments/${c.comment.id}`, ctx.admin, { body: `Hi ${mentionToken(sam.id)}` }));
    expect(await mentionsIn(sam)).toHaveLength(2);
    const same = await ok<TaskCommentResultDTO>(req("PATCH", `/api/comments/${c.comment.id}`, ctx.admin, { body: `Hi ${mentionToken(sam.id)}` }));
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

  it("show on every card list, and a sub-task's roll up to its parent", async () => {
    const task = await mkTask();
    const sub = await mkTask("Sub", { parentId: task.id });
    await postOk(sub.id, "On the sub-task", sam.cookie);
    const tasks = (await ok<PhaseListDTO>(req("GET", `/api/projects/${pid}/phases`, ctx.admin))).tasks;
    expect(tasks.find((t) => t.id === sub.id)).toMatchObject({ commentCount: 1, hasUnreadComments: true });
    // The parent dots on its sub-task's unread while its own `commentCount` stays per-task.
    expect(tasks.find((t) => t.id === task.id)).toMatchObject({ commentCount: 0, hasUnreadComments: true });
    expect(await getTask(task.id, ctx.admin)).toMatchObject({ commentCount: 0, hasUnreadComments: true });
    const listed = await ok<TaskDTO[]>(req("GET", `/api/projects/${pid}/tasks`, ctx.admin));
    expect(listed.find((t) => t.id === sub.id)).toMatchObject({ hasUnreadComments: true });
    expect(listed.find((t) => t.id === task.id)).toMatchObject({ hasUnreadComments: true });
    const all = await ok<TaskDTO[]>(req("GET", "/api/tasks", ctx.admin));
    expect(all.find((t) => t.id === sub.id)).toMatchObject({ hasUnreadComments: true });
    expect(all.find((t) => t.id === task.id)).toMatchObject({ hasUnreadComments: true });

    // An archived sub-task's doesn't count.
    await ctx.db`UPDATE tasks SET archived_at = now() WHERE id = ${sub.id}`;
    expect(await getTask(task.id, ctx.admin)).toMatchObject({ hasUnreadComments: false });
    await ctx.db`UPDATE tasks SET archived_at = NULL WHERE id = ${sub.id}`;

    // The pinned dock.
    await ok(req("PATCH", `/api/tasks/${task.id}`, ctx.admin, { isPinned: true }));
    await postOk(task.id, "On the parent", sam.cookie);
    const pinned = await ok<PinnedTaskDTO[]>(req("GET", "/api/tasks/pinned", ctx.admin));
    expect(pinned.find((t) => t.id === task.id)).toMatchObject({ commentCount: 1, hasUnreadComments: true });

    // The backlog: everyone in the workspace sees it, from the moment their account exists.
    const idea = await ok<TaskDTO>(req("POST", "/api/backlog/tasks", sam.cookie, { title: "Idea" }));
    await postOk(idea.id, "Thoughts?", sam.cookie);
    const backlog = await ok<BacklogDTO>(req("GET", "/api/backlog", vic.cookie));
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

describe("merged thread", () => {
  it("merges the parent's and its sub-tasks' comments oldest first, counts the thread and pages it together", async () => {
    const parent = await mkTask();
    const a = await mkTask("A one", { parentId: parent.id });
    const b = await mkTask("B two", { parentId: parent.id });
    await postOk(parent.id, "On the parent");
    await postOk(a.id, "First on A");
    await postOk(b.id, "First on B");
    await postOk(a.id, "Second on A");
    await postOk(parent.id, "Second on the parent");

    const full = await list(parent.id);
    expect(full.comments.map((c) => [c.taskId, c.body])).toEqual([
      [parent.id, "On the parent"],
      [a.id, "First on A"],
      [b.id, "First on B"],
      [a.id, "Second on A"],
      [parent.id, "Second on the parent"],
    ]);
    expect(full).toMatchObject({ commentCount: 5, total: 5, hasOlder: false, nextBefore: null, canComment: true });
    expect(full.threadTasks).toEqual([{ id: a.id, title: "A one" }, { id: b.id, title: "B two" }]);
    // A sub-task's own page still holds only its own comments, with no thread names.
    expect((await list(a.id)).comments.map((c) => c.body)).toEqual(["First on A", "Second on A"]);
    expect((await list(a.id)).threadTasks).toEqual([]);

    // Paging runs over the merged set, oldest first within a page.
    const p1 = await list(parent.id, ctx.admin, "?limit=2");
    expect(p1.comments.map((c) => c.body)).toEqual(["Second on A", "Second on the parent"]);
    expect(p1).toMatchObject({ commentCount: 5, total: 5, hasOlder: true });
    const p2 = await list(parent.id, ctx.admin, `?limit=2&before=${p1.nextBefore}`);
    expect(p2.comments.map((c) => c.body)).toEqual(["First on A", "First on B"]);
    expect(p2.hasOlder).toBe(true);
    const p3 = await list(parent.id, ctx.admin, `?limit=2&before=${p2.nextBefore}`);
    expect(p3.comments.map((c) => c.body)).toEqual(["On the parent"]);
    expect(p3).toMatchObject({ hasOlder: false, nextBefore: null });
  });

  it("keeps deleted comments' placeholders in the merged timeline", async () => {
    const parent = await mkTask();
    const sub = await mkTask("Sub", { parentId: parent.id });
    await postOk(parent.id, "One");
    const b = await postOk(sub.id, "Two");
    await postOk(parent.id, "Three");
    await ok(req("DELETE", `/api/comments/${b.comment.id}`, ctx.admin));
    const page = await list(parent.id);
    expect(page.comments.map((c) => [c.taskId, c.deletedAt !== null])).toEqual([[parent.id, false], [sub.id, true], [parent.id, false]]);
    expect(page).toMatchObject({ commentCount: 2, total: 3 });
    // The write result counts the thread the sheet shows; `commentCount` stays per-task-own.
    expect((await postOk(sub.id, "Four")).threadCommentCount).toBe(3);
    expect((await postOk(parent.id, "Five")).threadCommentCount).toBe(4);
    const six = await postOk(sub.id, "Six");
    expect(six.threadCommentCount).toBe(5);
    expect(six.commentCount).toBe(2);
  });

  it("names the sub-tasks with comments on the page by their current titles", async () => {
    const parent = await mkTask();
    const sub = await mkTask("Sub", { parentId: parent.id });
    await postOk(sub.id, "Here");
    expect((await list(parent.id)).threadTasks).toEqual([{ id: sub.id, title: "Sub" }]);
    await ok(req("PATCH", `/api/tasks/${sub.id}`, ctx.admin, { title: "Sub 2" }));
    expect((await list(parent.id)).threadTasks).toEqual([{ id: sub.id, title: "Sub 2" }]);
  });

  it("leaves an archived sub-task's comments out of the parent's timeline", async () => {
    const parent = await mkTask();
    const live = await mkTask("Live", { parentId: parent.id });
    const gone = await mkTask("Gone", { parentId: parent.id });
    await postOk(gone.id, "On the archived one");
    await postOk(live.id, "On the live one");
    await ctx.db`UPDATE tasks SET archived_at = now() WHERE id = ${gone.id}`;
    const page = await list(parent.id);
    expect(page.comments.map((c) => c.taskId)).toEqual([live.id]);
    expect(page).toMatchObject({ commentCount: 1, total: 1, threadTasks: [{ id: live.id, title: "Live" }] });
    // The archived sub-task's own page still holds its own comments, read only.
    expect((await list(gone.id)).comments.map((c) => c.body)).toEqual(["On the archived one"]);
  });

  it("moves a task's comments into and out of a parent's timeline with the structure", async () => {
    const a = await mkTask("Task A");
    const b = await mkTask("Task B");
    await postOk(b.id, "Written while free-standing");
    expect((await list(a.id)).comments).toEqual([]);
    expect((await req("POST", `/api/tasks/${b.id}/nest`, ctx.admin, { parentId: a.id })).statusCode).toBe(200);
    const merged = await list(a.id);
    expect(merged.comments.map((c) => [c.taskId, c.body])).toEqual([[b.id, "Written while free-standing"]]);
    expect(merged.threadTasks).toEqual([{ id: b.id, title: "Task B" }]);
    await ok(req("POST", `/api/tasks/${b.id}/promote`, ctx.admin));
    expect((await list(a.id)).comments).toEqual([]);
    expect((await list(b.id)).comments.map((c) => c.body)).toEqual(["Written while free-standing"]);
  });
});

describe("reading the thread", () => {
  it("marks a parent's read with all its sub-tasks', and their mention notifications", async () => {
    const parent = await mkTask();
    const a = await mkTask("Sub A", { parentId: parent.id });
    const b = await mkTask("Sub B", { parentId: parent.id });
    await postOk(parent.id, `Hello ${mentionToken(vic.id)}`, sam.cookie);
    await postOk(a.id, `Look ${mentionToken(vic.id)}`, sam.cookie);
    await postOk(b.id, "On B", sam.cookie);
    expect(await getTask(parent.id, vic.cookie)).toMatchObject({ hasUnreadComments: true });

    const read = await markRead(parent.id, vic.cookie);
    expect(read).toMatchObject({ taskId: parent.id, readAt: expect.any(String), notificationsRead: 2 });
    expect(read.summaries.map((s) => s.taskId).sort((x, y) => x - y)).toEqual([parent.id, a.id, b.id].sort((x, y) => x - y));
    for (const s of read.summaries) expect(s.hasUnreadComments).toBe(false);
    expect(await getTask(parent.id, vic.cookie)).toMatchObject({ hasUnreadComments: false });
    expect(await getTask(a.id, vic.cookie)).toMatchObject({ hasUnreadComments: false });
    expect(await getTask(b.id, vic.cookie)).toMatchObject({ hasUnreadComments: false });
    expect((await mentionsIn(vic)).every((n) => n.readAt !== null)).toBe(true);
    // One marker per task in the thread, and the writer's state is untouched.
    const markers = await ctx.db<{ task_id: number }[]>`SELECT task_id FROM task_comment_reads WHERE user_id = ${vic.id}`;
    expect(markers.map((r) => r.task_id).sort((x, y) => x - y)).toEqual([parent.id, a.id, b.id].sort((x, y) => x - y));
    expect(await getTask(parent.id, ctx.admin)).toMatchObject({ hasUnreadComments: true });
  });

  it("opening a sub-task clears only its own, and recomputes the parent's dot", async () => {
    const parent = await mkTask();
    const a = await mkTask("Sub A", { parentId: parent.id });
    const b = await mkTask("Sub B", { parentId: parent.id });
    await postOk(a.id, "On A", sam.cookie);
    await postOk(b.id, "On B", sam.cookie);

    const read = await markRead(a.id, vic.cookie);
    expect(read).toMatchObject({ taskId: a.id, notificationsRead: 0 });
    expect(read.summaries).toEqual([
      { taskId: a.id, hasUnreadComments: false },
      { taskId: parent.id, hasUnreadComments: true }, // B is still unread
    ]);
    expect(await getTask(a.id, vic.cookie)).toMatchObject({ hasUnreadComments: false });
    expect(await getTask(parent.id, vic.cookie)).toMatchObject({ hasUnreadComments: true });
    const second = await markRead(b.id, vic.cookie);
    expect(second.summaries).toEqual([
      { taskId: b.id, hasUnreadComments: false },
      { taskId: parent.id, hasUnreadComments: false },
    ]);
    expect(await getTask(parent.id, vic.cookie)).toMatchObject({ hasUnreadComments: false });
  });

  it("dots the Pinned list from a sub-task the list never asks for", async () => {
    const task = await mkTask();
    const sub = await mkTask("Sub", { parentId: task.id });
    await ok(req("PATCH", `/api/tasks/${task.id}`, ctx.admin, { isPinned: true }));
    await postOk(sub.id, "On the sub-task", sam.cookie);
    const pinned = await ok<PinnedTaskDTO[]>(req("GET", "/api/tasks/pinned", ctx.admin));
    // The Pinned query only names the parent, yet the child's unread still rolls up to its dot.
    expect(pinned.find((t) => t.id === task.id)).toMatchObject({ commentCount: 0, hasUnreadComments: true });
    expect(await markRead(task.id, ctx.admin)).toMatchObject({ notificationsRead: 0 });
    expect((await ok<PinnedTaskDTO[]>(req("GET", "/api/tasks/pinned", ctx.admin))).find((t) => t.id === task.id)).toMatchObject({
      hasUnreadComments: false,
    });
  });
});

describe("task references", () => {
  it("refuses tokens for tasks outside the project on posts and edits, and accepts those inside", async () => {
    const task = await mkTask();
    const beta = await createProject(ctx, ctx.admin, "Beta", "2030-02-01", "2030-04-01");
    const betaPhase = (await ok<PhaseListDTO>(req("GET", `/api/projects/${beta}/phases`, ctx.admin))).phases[0]!.id;
    const foreign = await mkTask("Foreign", {}, beta, betaPhase);
    const refused = await post(task.id, `see ${referenceToken(foreign.id)}`);
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toBe(`Only tasks in this task's project can be referenced (not task ${foreign.id})`);

    const target = await mkTask("Design");
    const c = await postOk(task.id, `see ${referenceToken(target.id)} and myself ${referenceToken(task.id)}`);
    expect(c.comment.references).toEqual([
      { taskId: target.id, title: "Design", archived: false, available: true },
      { taskId: task.id, title: "Build", archived: false, available: true },
    ]);
    expect(c.commentCount).toBe(1);
    // An edit with a foreign token is refused the same way; the comment keeps its text.
    const badEdit = await req("PATCH", `/api/comments/${c.comment.id}`, ctx.admin, { body: `no ${referenceToken(foreign.id)}` });
    expect(badEdit.statusCode).toBe(400);
    expect(badEdit.json().error).toContain(`task ${foreign.id}`);
    expect((await list(task.id)).comments[0]!.body).toBe(c.comment.body);
    // A rename shows through, as with mention names.
    await ok(req("PATCH", `/api/tasks/${target.id}`, ctx.admin, { title: "Design 2" }));
    expect((await list(task.id)).comments[0]!.references[0]).toMatchObject({ title: "Design 2" });
  });

  it("stores the single-! token and still reads, checks and resolves the older !! form", async () => {
    const task = await mkTask();
    const target = await mkTask("Design");
    expect(referenceToken(target.id)).toBe(`![task:${target.id}]`);
    const beta = await createProject(ctx, ctx.admin, "Beta", "2030-02-01", "2030-04-01");
    const betaPhase = (await ok<PhaseListDTO>(req("GET", `/api/projects/${beta}/phases`, ctx.admin))).phases[0]!.id;
    const foreign = await mkTask("Foreign", {}, beta, betaPhase);
    expect((await post(task.id, `old !![task:${foreign.id}]`)).statusCode).toBe(400);
    const c = await postOk(task.id, `old !![task:${target.id}] and new ![task:${target.id}]`);
    expect(c.comment.body).toBe(`old !![task:${target.id}] and new ![task:${target.id}]`);
    expect(c.comment.references).toEqual([{ taskId: target.id, title: "Design", archived: false, available: true }]);
  });

  it("resolves archived, deleted and hidden targets", async () => {
    const task = await mkTask();
    const gone = await mkTask("Gone");
    const hidden = await mkTask("Hidden");
    await postOk(task.id, `${referenceToken(gone.id)} ${referenceToken(hidden.id)}`);
    await ok(req("POST", `/api/tasks/${gone.id}/archive`, ctx.admin));
    // Move Hidden where only its new owner can see it, so Ada's read of it fails.
    const board = await ok<ProjectDetailDTO>(req("GET", "/api/personal-project", sam.cookie));
    await ctx.db`UPDATE tasks SET project_id = ${board.project.id} WHERE id = ${hidden.id}`;
    const [page] = (await list(task.id)).comments;
    expect(page!.references).toEqual([
      { taskId: gone.id, title: "Gone", archived: true, available: true },
      { taskId: hidden.id, title: "", archived: false, available: false },
    ]);
    expect((await req("DELETE", `/api/tasks/${gone.id}/permanent`, ctx.admin)).statusCode).toBe(204);
    const [deleted] = (await list(task.id)).comments;
    expect(deleted!.references[0]).toEqual({ taskId: gone.id, title: "", archived: false, available: false });
  });

  it("notifies nobody, and renders in mention excerpts and mails as !Title", async () => {
    const task = await mkTask();
    const design = await mkTask("Design");
    await postOk(task.id, `see ${referenceToken(design.id)}`);
    for (const u of [ada, sam, vic, pat, sue]) expect(await mentionsIn(u)).toEqual([]);

    ctx.mail.sent.length = 0;
    await postOk(task.id, `${mentionToken(vic.id)} look at ${referenceToken(design.id)}`);
    const [n] = await mentionsIn(vic);
    expect(n!.payload).toMatchObject({ excerpt: "@vic look at !Design" });
    expect(await mailTo()).toContain("vic@example.com");
    const mail = ctx.mail.sent.find((m) => m.to === "vic@example.com")!;
    expect(mail.text).toContain("look at !Design");
  });

  it("the picker offers the project's tasks and sub-tasks, each scoped to its own project", async () => {
    const task = await mkTask();
    const sub = await mkTask("Sub", { parentId: task.id });
    const other = await mkTask("Other");
    const listed = await refCandidates(task.id);
    expect(listed.tasks).toEqual([
      { id: other.id, title: "Other", parentId: null, parentTitle: null },
      { id: sub.id, title: "Sub", parentId: task.id, parentTitle: "Build" },
    ]);
    // The requested task never offers itself; archived ones aren't offered; a sub-task asks over its own project.
    expect((await refCandidates(sub.id)).tasks.map((t) => t.id)).toEqual([task.id, other.id].sort((x, y) => x - y));
    await ok(req("POST", `/api/tasks/${other.id}/archive`, ctx.admin));
    expect((await refCandidates(task.id)).tasks.map((t) => t.id)).toEqual([sub.id]);
    // Access matches reading the task: 404 for an outsider, 200 for a viewer.
    expect((await req("GET", `/api/tasks/${task.id}/reference-candidates`, out.cookie)).statusCode).toBe(404);
    expect((await req("GET", `/api/tasks/${task.id}/reference-candidates`, vic.cookie)).statusCode).toBe(200);

    // The backlog counts as one project; a Personal Board task offers only that board.
    const idea = await ok<TaskDTO>(req("POST", "/api/backlog/tasks", sam.cookie, { title: "Idea" }));
    const idea2 = await ok<TaskDTO>(req("POST", "/api/backlog/tasks", sam.cookie, { title: "Idea 2" }));
    expect((await refCandidates(idea.id, sam.cookie)).tasks.map((t) => t.id)).toEqual([idea2.id]);
    const board = await ok<ProjectDetailDTO>(req("GET", "/api/personal-project", sam.cookie));
    const column = (await ok<PhaseListDTO>(req("GET", `/api/projects/${board.project.id}/phases`, sam.cookie))).phases[0]!.id;
    const mine = (await ok<{ task: TaskDTO }>(req("POST", `/api/projects/${board.project.id}/tasks`, sam.cookie, { phaseId: column, title: "Private" }))).task;
    const mine2 = (await ok<{ task: TaskDTO }>(req("POST", `/api/projects/${board.project.id}/tasks`, sam.cookie, { phaseId: column, title: "Also mine" }))).task;
    const subMine = (await ok<{ task: TaskDTO }>(req("POST", `/api/projects/${board.project.id}/tasks`, sam.cookie, { phaseId: column, title: "My sub", parentId: mine.id }))).task;
    expect((await refCandidates(mine.id, sam.cookie)).tasks).toEqual([
      { id: mine2.id, title: "Also mine", parentId: null, parentTitle: null },
      { id: subMine.id, title: "My sub", parentId: mine.id, parentTitle: "Private" },
    ]);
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

  it("lists the merged thread with taskIds and !Title, and accepts same-project references only", async () => {
    const parent = await mkTask();
    const sub = await mkTask("Sub", { parentId: parent.id });
    const design = await mkTask("Design");
    await postOk(sub.id, `Done ${referenceToken(design.id)}`, sam.cookie);
    await postOk(parent.id, "On the parent");
    const key = await createApiKey(ctx, sam.cookie);

    const page = await toolOk(ctx, key, "list_task_comments", { taskId: parent.id });
    expect(page.comments).toMatchObject([
      { taskId: sub.id, text: "Done !Design", references: [{ id: design.id, title: "Design", archived: false }] },
      { taskId: parent.id, text: "On the parent", references: [] },
    ]);
    expect(page).toMatchObject({ commentCount: 2, total: 2 });

    const added = await toolOk(ctx, key, "add_task_comment", { taskId: sub.id, body: `See ${referenceToken(design.id)}` });
    expect(added.comment).toMatchObject({ taskId: sub.id, text: `See !Design` });
    const beta = await createProject(ctx, ctx.admin, "Beta", "2030-02-01", "2030-04-01");
    const betaPhase = (await ok<PhaseListDTO>(req("GET", `/api/projects/${beta}/phases`, ctx.admin))).phases[0]!.id;
    const foreign = await mkTask("Foreign", {}, beta, betaPhase);
    const refused = await callTool(ctx, key, "add_task_comment", { taskId: sub.id, body: `No ${referenceToken(foreign.id)}` });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain("Only tasks in this task's project can be referenced");

    // The older !![task:<id>] form is still accepted, checked and read the same way.
    const older = await toolOk(ctx, key, "add_task_comment", { taskId: sub.id, body: `Older !![task:${design.id}]` });
    expect(older.comment).toMatchObject({ text: "Older !Design", references: [{ id: design.id, title: "Design", archived: false }] });
    const olderForeign = await callTool(ctx, key, "add_task_comment", { taskId: sub.id, body: `No !![task:${foreign.id}]` });
    expect(olderForeign.isError).toBe(true);
  });
});

describe("the card's newest comment", () => {
  it("names the thread's newest active comment, rolled up from non-archived sub-tasks, and falls back when it goes", async () => {
    const parent = await mkTask("P");
    const sub = await mkTask("S", { parentId: parent.id });
    expect((await getTask(parent.id, ctx.admin)).latestComment).toBeNull();

    await postOk(parent.id, "First\nsecond line");
    const own = (await getTask(parent.id, ctx.admin)).latestComment;
    // The author, the first few lines kept, and when it was written.
    expect(own).toMatchObject({ authorName: "Ada Admin", text: "First\nsecond line" });
    expect(own!.createdAt).toMatch(/T/);

    // A newer comment on a sub-task wins on the parent (the merged thread), mentions read as in
    // the sheet, and the sub-task's own line still covers only its own comments.
    await ctx.db`UPDATE task_comments SET created_at = created_at - interval '1 minute'`;
    const onSub = await postOk(sub.id, `Ping ${mentionToken(sam.id)} over here`, sam.cookie);
    // The line carries the comment's id, so a click on the card can jump to it in the sheet.
    expect((await getTask(parent.id, ctx.admin)).latestComment).toMatchObject({ id: onSub.comment.id, authorName: "sam", text: "Ping @sam over here" });
    expect((await getTask(sub.id, ctx.admin)).latestComment).toMatchObject({ text: "Ping @sam over here" });
    // ...and it lands on the canvas's task rows, which is where the expanded card reads it from.
    const canvasTasks = (await ok<PhaseListDTO>(req("GET", `/api/projects/${pid}/phases`, ctx.admin))).tasks;
    expect(canvasTasks.find((t) => t.id === parent.id)!.latestComment).toMatchObject({ text: "Ping @sam over here" });

    // Deleting the newest falls back to the one before it, and a sub-task that goes dark (archived)
    // stops feeding the parent's line.
    await ok(req("DELETE", `/api/comments/${onSub.comment.id}`, sam.cookie));
    expect((await getTask(parent.id, ctx.admin)).latestComment).toMatchObject({ id: own!.id, text: "First\nsecond line" });
    expect((await getTask(sub.id, ctx.admin)).latestComment).toBeNull();
    await postOk(sub.id, "On the archived sub");
    await ctx.db`UPDATE tasks SET archived_at = now() WHERE id = ${sub.id}`;
    expect((await getTask(parent.id, ctx.admin)).latestComment).toMatchObject({ text: "First\nsecond line" });
  });

  it("reads task references by their current titles", async () => {
    const design = await mkTask("Design");
    const task = await mkTask();
    await postOk(task.id, `Done after ${referenceToken(design.id)}`);
    expect((await getTask(task.id, ctx.admin)).latestComment).toMatchObject({ authorName: "Ada Admin", text: "Done after !Design" });

    // The line follows the current title: a rename is what the card shows next, as in the sheet.
    await ok(req("PATCH", `/api/tasks/${design.id}`, ctx.admin, { title: "Design v2" }));
    expect((await getTask(task.id, ctx.admin)).latestComment).toMatchObject({ text: "Done after !Design v2" });
  });
});

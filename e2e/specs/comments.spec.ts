import { addProjectMember, seedProject, uniq } from "../support/app";
import { expect, test } from "../support/fixtures";

test("a comment that mentions someone notifies them live, and their reply shows up live", async ({ page, member }) => {
  const project = uniq("Copy");
  // Unique, as other tests (or repeats) may notify the same member meanwhile.
  const title = uniq("Proofread landing page");
  const { projectId, tasks } = await seedProject(page.request, project, { Review: [title] });
  await addProjectMember(page.request, projectId, member.info.id);
  const taskUrl = `/projects/${projectId}/tasks/${tasks[title]}`;

  // The member is somewhere else in the app, with no unread notifications for this yet.
  const m = member.page;
  await m.goto("/backlog");
  const bell = m.getByRole("button", { name: /^Notifications/ });
  await expect(bell).toBeVisible();
  const unread = async () => Number((await bell.getAttribute("aria-label"))!.match(/(\d+) unread/)?.[1] ?? 0);
  const unreadBefore = await unread();

  // The admin writes a comment and mentions them with the @ picker.
  await page.goto(taskUrl);
  const sheet = page.getByRole("dialog", { name: title });
  const box = sheet.getByRole("textbox", { name: "Add a comment" });
  await box.click();
  // The whole name: the picker lists at most eight people, and every run invites another Bea.
  await box.pressSequentially(`Can you take this one, @${member.info.name}`);
  const picker = page.getByRole("listbox", { name: "Mention someone" });
  await picker.getByRole("option").filter({ hasText: member.info.email }).click();
  await box.pressSequentially("? Thanks");
  await sheet.getByRole("button", { name: "Post" }).click();

  const comments = sheet.getByRole("list", { name: "Comments" });
  await expect(comments).toContainText("Can you take this one,");
  await expect(comments.locator("[data-mention]")).toHaveText(`@${member.info.name}`);
  await expect(sheet.getByRole("heading", { name: "Comments · 1" })).toBeVisible();

  // The member's bell counts it without a reload.
  await expect.poll(unread).toBeGreaterThan(unreadBefore);
  await bell.click();
  const notification = m.getByRole("button", { name: `Unread: Ada Admin mentioned you on “${title}”` });
  await expect(notification).toBeVisible();
  await notification.click();

  // It opens the task at the comment.
  await expect(m).toHaveURL(new RegExp(`/projects/${projectId}/tasks/${tasks[title]}`));
  const theirSheet = m.getByRole("dialog", { name: title });
  await expect(theirSheet.getByRole("list", { name: "Comments" })).toContainText("Can you take this one,");

  // Their reply reaches the admin's open panel without a reload.
  const reply = theirSheet.getByRole("textbox", { name: "Add a comment" });
  await reply.fill("On it!");
  await theirSheet.getByRole("button", { name: "Post" }).click();
  await expect(comments).toContainText("On it!");
  await expect(sheet.getByRole("heading", { name: "Comments · 2" })).toBeVisible();
});

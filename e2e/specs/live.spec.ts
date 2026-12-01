import { card, openProject, phase, renameInPlace, seedProject, uniq } from "../support/app";
import { expect, test } from "../support/fixtures";

// Two tabs of one signed-in browser: each tab has its own live stream (the server skips the tab
// that made a change), so what one tab does reaches the other without a reload. Neither tab is
// reloaded or brought to the front after its first load, so window-focus refetches don't count.
test("a second tab receives changes live", async ({ page, context }) => {
  const project = uniq("Live");
  const { projectId } = await seedProject(page.request, project, { Doing: ["Existing task"] });

  const watcher = await openProject(page, projectId, project);
  const other = await context.newPage();
  const editor = await openProject(other, projectId, project);

  // A new task.
  await phase(editor, "Doing").getByRole("button", { name: "Add task to Doing" }).click();
  await phase(editor, "Doing").getByRole("textbox", { name: "Task title" }).fill("Added in the other tab");
  await phase(editor, "Doing").getByRole("button", { name: "Add", exact: true }).click();
  await expect(card(phase(watcher, "Doing"), "Added in the other tab")).toBeVisible();

  // A status change.
  await card(editor, "Existing task").getByRole("radiogroup", { name: "Status of Existing task" }).getByRole("radio", { name: "In progress" }).click();
  await expect(card(watcher, "Existing task").getByRole("radio", { name: "In progress" })).toBeChecked();

  // A rename, in place.
  await renameInPlace(other, "Existing task", "Renamed in the other tab");
  await expect(card(watcher, "Renamed in the other tab")).toBeVisible();

  // A new phase.
  await editor.getByRole("button", { name: "Add phase", exact: true }).last().click();
  await editor.getByRole("textbox", { name: "Name" }).fill("Done soon");
  await editor.getByRole("textbox", { name: "Name" }).press("Enter");
  await expect(phase(watcher, "Done soon")).toBeVisible();

  // And a project created on the other tab's roadmap appears on this one.
  await page.goto("/");
  const second = uniq("Live roadmap");
  await other.goto("/");
  await other.getByRole("button", { name: "New project", exact: true }).click();
  await other.getByRole("dialog", { name: "New project" }).getByRole("textbox", { name: "Name" }).fill(second);
  await other.getByRole("dialog", { name: "New project" }).getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("list", { name: "Project timeline" }).getByRole("listitem", { name: new RegExp(`^${second},`) })).toBeVisible();

  await other.close();
});

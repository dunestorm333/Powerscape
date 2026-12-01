import { addProjectMember, card, cardMenu, filterChip, openProject, phase, renameInPlace, seedProject, uniq } from "../support/app";
import { expect, test } from "../support/fixtures";

test("tasks and sub-tasks on the phase canvas", async ({ page }) => {
  const name = uniq("Canvas");
  const { projectId } = await seedProject(page.request, name, { Design: [], Build: [] });
  const view = await openProject(page, projectId, name);
  const design = phase(view, "Design");

  await design.getByRole("button", { name: "Add task to Design" }).click();
  const form = design.getByRole("form", { name: "New task in Design" });
  await form.getByRole("textbox", { name: "Task title" }).fill("Sketch wireframes");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  const task = card(design, "Sketch wireframes");
  await expect(task).toBeVisible();
  await expect(design).toContainText("0 / 1");

  // A sub-task, added from the card.
  await task.getByRole("button", { name: "Add sub-task" }).click();
  await task.getByRole("textbox", { name: "New sub-task of Sketch wireframes" }).fill("Mobile layout");
  await task.getByRole("textbox", { name: "New sub-task of Sketch wireframes" }).press("Enter");
  const subtasks = task.getByRole("list", { name: "Sub-tasks of Sketch wireframes" });
  await expect(subtasks.getByRole("button", { name: "Mobile layout", exact: true })).toBeVisible();
  // The parent can't be done while a sub-task is open.
  await expect(task.getByRole("radiogroup", { name: "Status of Sketch wireframes" }).getByRole("radio", { name: "Done" })).toBeDisabled();

  // Another sub-task, from the task panel.
  await task.getByRole("button", { name: "Sketch wireframes", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Sketch wireframes" });
  await sheet.getByRole("textbox", { name: "New sub-task of Sketch wireframes" }).fill("Desktop layout");
  await sheet.getByRole("textbox", { name: "New sub-task of Sketch wireframes" }).press("Enter");
  await expect(subtasks.getByRole("button", { name: "Desktop layout", exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Close task" }).click();
  await expect(sheet).toBeHidden();

  // Finishing both sub-tasks, then the task.
  for (const sub of ["Mobile layout", "Desktop layout"]) {
    await subtasks.getByRole("radiogroup", { name: `Status of ${sub}` }).getByRole("radio", { name: "Done" }).click();
  }
  const done = task.getByRole("radiogroup", { name: "Status of Sketch wireframes" }).getByRole("radio", { name: "Done" });
  await expect(done).toBeEnabled();
  await done.click();
  await expect(done).toBeChecked();
  // The phase's progress counts sub-tasks too.
  await expect(design).toContainText("3 / 3 · 100%");

  // Moving the task to the next phase from its menu.
  await task.getByRole("button", { name: "Actions for Sketch wireframes" }).click();
  await page.getByRole("menuitem", { name: "To Build" }).click();
  await expect(card(phase(view, "Build"), "Sketch wireframes")).toBeVisible();
  await expect(card(design, "Sketch wireframes")).toHaveCount(0);

  // It all survives a reload.
  await page.reload();
  const build = phase(page.getByRole("dialog", { name }), "Build");
  await expect(card(build, "Sketch wireframes").getByRole("list", { name: "Sub-tasks of Sketch wireframes" }).getByRole("listitem")).toHaveCount(2);
});

test("renaming a task in place from its right-click menu", async ({ page }) => {
  const name = uniq("Rename");
  const { projectId, tasks } = await seedProject(page.request, name, { Draft: ["Write intro"] });
  const view = await openProject(page, projectId, name);

  const title = await renameInPlace(page, "Write intro", "Write the introduction");
  await expect(title).toBeHidden();
  await expect(card(view, "Write the introduction")).toBeVisible();
  // No panel opened: the rename happened on the card.
  await expect(page.getByRole("dialog", { name: "Write the introduction" })).toHaveCount(0);

  // Escape leaves the title as it was.
  await cardMenu(page, "Write the introduction", "Rename");
  await title.fill("Something else");
  await title.press("Escape");
  await expect(title).toBeHidden();
  await expect(card(view, "Write the introduction")).toBeVisible();

  const saved = await page.request.get(`/api/tasks/${tasks["Write intro"]}`);
  expect((await saved.json()).title).toBe("Write the introduction");
});

// Chips are native HTML5 draggables (draggable + dataTransfer), so locator.dragTo, whose mouse
// moves make Chromium fire dragstart/dragover/drop, drops them, from the bar or its "+N more" list.
test("dragging tag and member chips onto tasks", async ({ page, member }) => {
  const name = uniq("Chips");
  const tag = uniq("urgent");
  const { projectId } = await seedProject(page.request, name, { Plan: ["Book venue", "Order food"] });
  await addProjectMember(page.request, projectId, member.info.id);
  const view = await openProject(page, projectId, name);
  const filters = view.getByRole("search", { name: "Filter tasks" });

  // A new tag, from the filter bar's Tags group.
  await filters.getByRole("button", { name: "New tag" }).click();
  await page.getByRole("dialog", { name: "New tag" }).getByRole("textbox", { name: "Tag name" }).fill(tag);
  await page.getByRole("dialog", { name: "New tag" }).getByRole("button", { name: "Create tag" }).click();
  await expect(page.getByRole("dialog", { name: "New tag" })).toBeHidden();
  const tags = filters.getByRole("group", { name: "Tags", exact: true });

  const venue = card(view, "Book venue");
  await (await filterChip(tags, tag)).dragTo(venue.locator("[data-task-section]"));
  await expect(venue.getByRole("list", { name: "Tags" })).toContainText(tag);
  await expect(card(view, "Order food").getByRole("list", { name: "Tags" })).toHaveCount(0);

  // Dropping a member hands the task to them.
  const food = card(view, "Order food");
  await expect(food.getByTitle("Owner: Ada Admin")).toBeVisible();
  const memberChip = await filterChip(filters.getByRole("group", { name: "Members", exact: true }), member.info.name);
  await memberChip.dragTo(food.locator("[data-task-section]"));
  await expect(food.getByTitle(`Owner: ${member.info.name}`)).toBeVisible();

  // Filtering by the tag chip (a click, not a drag) keeps only the tagged task.
  await (await filterChip(tags, tag)).click();
  await expect(card(view, "Order food")).toHaveCount(0);
  await expect(venue).toBeVisible();
  await (await filterChip(tags, tag)).click();
  await expect(card(view, "Order food")).toBeVisible();

  // The member sees the task as theirs on the Team overview.
  await member.page.goto("/team");
  await expect(member.page.getByRole("region", { name: `${member.info.name} workload` })).toContainText(name);
});

test("jumping to a task by typing #<id> in search", async ({ page }) => {
  const name = uniq("Jump");
  const { projectId, tasks } = await seedProject(page.request, name, { Phase: ["Find me", "Not me"] });
  const id = tasks["Find me"]!;

  await page.goto("/backlog");
  const search = page.getByRole("combobox", { name: "Search tasks, tags, projects and phases" });
  await search.click();
  await search.fill(`#${id}`);
  await expect(page.getByRole("option", { name: new RegExp(`#${id} Find me`) })).toHaveAttribute("aria-selected", "true");
  await search.press("Enter");

  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/tasks/${id}$`));
  await expect(page.getByRole("dialog", { name: "Find me" }).getByRole("heading", { name: "Find me" })).toBeVisible();
});

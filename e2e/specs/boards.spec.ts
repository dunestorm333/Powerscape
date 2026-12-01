import { card, cardMenu, openProject, phase, seedProject, uniq } from "../support/app";
import { expect, test } from "../support/fixtures";

test("a task's trip: Backlog, My board, Unscheduled, then a phase on the roadmap", async ({ page }) => {
  const title = uniq("Plan offsite");
  const project = uniq("Offsite");
  const { projectId } = await seedProject(page.request, project, { Venue: [] });

  // The backlog.
  await page.goto("/backlog");
  await page.getByRole("button", { name: "Add task to the backlog" }).click();
  const form = page.getByRole("form", { name: "New backlog task" });
  await form.getByRole("textbox", { name: "Task title" }).fill(title);
  await form.getByRole("combobox", { name: "Owner" }).selectOption({ label: "Ada Admin" });
  await form.getByRole("button", { name: "Add", exact: true }).click();
  const backlog = page.getByRole("list", { name: "Backlog tasks" });
  await expect(card(backlog, title)).toBeVisible();

  // To My board.
  await cardMenu(page, title, "Move to my board…");
  await expect(page.getByRole("region", { name: "Notifications" })).toContainText(`Moved "${title}" to your board`);
  await expect(card(page, title)).toHaveCount(0);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My board" }).click();
  await expect(page.getByRole("heading", { name: "My board", level: 1 })).toBeVisible();
  await expect(card(phase(page, "General"), title)).toBeVisible();

  // To the Unscheduled board.
  await cardMenu(page, title, "Move to Unscheduled");
  await expect(card(page, title)).toHaveCount(0);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Unscheduled" }).click();
  await expect(page.getByRole("heading", { name: "Unscheduled", level: 1 })).toBeVisible();
  await expect(card(phase(page, "General"), title)).toBeVisible();
  // The Unscheduled board also shows every project's unscheduled phases.
  await expect(phase(page.getByRole("region", { name: `Project ${project}` }), "Venue")).toBeVisible();

  // Into a project's phase, by dragging the card onto the dock's Roadmap target (the card menu here
  // lists every project's unscheduled phase, so its last items sit below the fold). Cards are
  // native HTML5 draggables, like the chips.
  await card(page, title).dragTo(page.getByTitle(/^Roadmap: pick a project and phase/));
  const dialog = page.getByRole("dialog", { name: "Move to roadmap" });
  await dialog.getByRole("combobox", { name: "Project" }).selectOption({ label: project });
  await dialog.getByRole("combobox", { name: "Phase" }).selectOption({ label: "Venue" });
  await dialog.getByRole("button", { name: "Move to roadmap" }).click();
  await expect(dialog).toBeHidden();
  await expect(card(phase(page.getByRole("region", { name: `Project ${project}` }), "Venue"), title)).toBeVisible();

  const view = await openProject(page, projectId, project);
  await expect(card(phase(view, "Venue"), title)).toBeVisible();

  // And back to the backlog from the project.
  await cardMenu(page, title, "Move to backlog…");
  await expect(card(view, title)).toHaveCount(0);
  await page.goto("/backlog");
  await expect(card(page.getByRole("list", { name: "Backlog tasks" }), title)).toBeVisible();
});

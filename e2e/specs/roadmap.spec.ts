import type { Locator, Page } from "@playwright/test";
import { openProject, phase, seedProject, uniq } from "../support/app";
import { expect, test } from "../support/fixtures";

/** A project's bar on the roadmap; its accessible name carries its dates. */
const bar = (page: Page, name: string) => page.getByRole("list", { name: "Project timeline" }).getByRole("listitem", { name: new RegExp(`^${name},`) });

const datesOf = async (bar: Locator) => (await bar.getAttribute("aria-label"))!.match(/\d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2}/)![0];

/** The phase headings of a project view, left to right. */
const phaseOrder = (view: Locator) => view.getByRole("region", { name: /^Phase / }).getByRole("heading", { level: 3 }).allInnerTexts();

test("creating a project on the roadmap and dragging it to new dates", async ({ page }) => {
  const name = uniq("Apollo");
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByRole("textbox", { name: "Name" }).fill(name);
  await dialog.getByRole("textbox", { name: "Description" }).fill("Made by the E2E suite");
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog).toBeHidden();

  const project = bar(page, name);
  await expect(project).toBeVisible();
  await expect(project).toHaveAccessibleName(/roadmap is locked/);
  const before = await datesOf(project);

  // Bars move only while the roadmap is unlocked. They are dragged with pointer events.
  await page.getByRole("button", { name: "Locked" }).click();
  await expect(project).toHaveAccessibleName(/Use arrow keys to move/);
  await project.scrollIntoViewIfNeeded();
  const box = (await project.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step++) await page.mouse.move(box.x + box.width / 2 + step * 20, y);
  await page.mouse.up();

  await expect(page.getByRole("region", { name: "Notifications" })).toContainText(`Moved ${name}`);
  await expect.poll(() => datesOf(project)).not.toBe(before);
  const after = await datesOf(project);
  expect(after.slice(0, 10) > before.slice(0, 10), `${after} should start after ${before}`).toBe(true);

  // The move is saved: a reload shows the new dates.
  await page.reload();
  await expect(bar(page, name)).toHaveAccessibleName(new RegExp(after));
});

test("adding, reordering and scheduling phases, then seeing them on the roadmap", async ({ page }) => {
  const name = uniq("Hermes");
  const { projectId } = await seedProject(page.request, name, {});
  const view = await openProject(page, projectId, name);

  for (const phaseName of ["Design", "Build", "Launch"]) {
    await view.getByRole("button", { name: "Add phase", exact: true }).last().click();
    await view.getByRole("textbox", { name: "Name" }).fill(phaseName);
    await view.getByRole("textbox", { name: "Name" }).press("Enter");
    await expect(phase(view, phaseName)).toBeVisible();
  }
  await expect.poll(() => phaseOrder(view)).toEqual(["Design", "Build", "Launch"]);

  // Move Launch ahead of Build from its menu.
  await view.getByRole("button", { name: "Actions for phase Launch" }).click();
  await page.getByRole("menuitem", { name: "Move left" }).click();
  await expect.poll(() => phaseOrder(view)).toEqual(["Design", "Launch", "Build"]);
  await page.reload();
  await expect.poll(() => phaseOrder(page.getByRole("dialog", { name }))).toEqual(["Design", "Launch", "Build"]);

  // New phases are unscheduled; spreading the project's dates over them puts them on the roadmap.
  await view.getByRole("button", { name: "Actions for phase Design" }).click();
  await page.getByRole("menuitem", { name: "Schedule…" }).click();
  const schedule = page.getByRole("dialog", { name: `Schedule of ${name}` });
  await schedule.getByRole("button", { name: "Expand phases" }).click();
  await schedule.getByRole("button", { name: "Save dates" }).click();
  await expect(schedule).toBeHidden();
  await expect(phase(view, "Design").getByRole("button", { name: "Unscheduled" })).toHaveCount(0);

  // Escape closes the project view (its Close button sits under the "Saved" toast for a while).
  await page.keyboard.press("Escape");
  await expect(view).toBeHidden();
  await page.getByRole("button", { name: `Show phases of ${name}` }).click();
  const phases = page.getByRole("listitem", { name: `Phases of ${name}` });
  for (const phaseName of ["Design", "Launch", "Build"]) {
    await expect(phases.getByRole("button", { name: new RegExp(`^Phase ${phaseName},`) })).toBeVisible();
  }

  // A phase bar opens the project view (Enter on the focused bar: the SVG bar is a thin target).
  await phases.getByRole("button", { name: /^Phase Build,/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}`));
  await expect(phase(page.getByRole("dialog", { name }), "Build")).toBeVisible();
});

test("archiving a phase and restoring it from Archived", async ({ page }) => {
  const name = uniq("Gemini");
  const { projectId } = await seedProject(page.request, name, { Research: ["Read papers"], Prototype: ["Solder board"] });
  const view = await openProject(page, projectId, name);

  await view.getByRole("button", { name: "Actions for phase Prototype" }).click();
  await page.getByRole("menuitem", { name: "Archive phase…" }).click();
  const confirm = page.getByRole("dialog", { name: "Archive “Prototype”?" });
  await confirm.getByRole("button", { name: "Archive phase" }).click();
  await expect(phase(view, "Prototype")).toHaveCount(0);
  await expect(phase(view, "Research")).toBeVisible();

  await page.goto("/archived");
  const archived = page.getByRole("listitem").filter({ hasText: "Prototype" }).filter({ hasText: name });
  await expect(archived).toContainText("1 task");
  await archived.getByRole("button", { name: "Restore" }).click();
  await expect(archived).toHaveCount(0);

  const restored = await openProject(page, projectId, name);
  await expect(phase(restored, "Prototype")).toBeVisible();
  await expect(phase(restored, "Prototype").getByRole("button", { name: "Solder board", exact: true })).toBeVisible();
});

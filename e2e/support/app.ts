import { expect, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { CONTEXT_OPTIONS, USER_PASSWORD } from "./env";

/** A name no other test (or earlier run against the same database) has used. */
export function uniq(label: string): string {
  return `${label} ${Math.random().toString(36).slice(2, 7)}`;
}

/** An email address for a new invited user. */
export function uniqEmail(who: string): string {
  return `${who}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}@e2e.test`;
}

// ---- Seeding through the API, as the page's signed-in user ----

async function ok<T>(res: Awaited<ReturnType<APIRequestContext["get"]>>): Promise<T> {
  expect(res.ok(), `${res.url()} answered ${res.status()}: ${await res.text()}`).toBeTruthy();
  return (await res.json()) as T;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Four working weeks from the next Monday (or today, on a Monday). */
function projectDates() {
  const start = new Date();
  start.setUTCHours(12, 0, 0, 0);
  while (start.getUTCDay() !== 1) start.setUTCDate(start.getUTCDate() + 1);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 25);
  return { startDate: iso(start), predictedEndDate: iso(end) };
}

export interface Seeded {
  projectId: number;
  phases: Record<string, number>;
  tasks: Record<string, number>;
}

/**
 * Makes a project through the API with the given phases, each with its top-level tasks: the
 * precondition for specs that test something else than creating them.
 */
export async function seedProject(request: APIRequestContext, name: string, phases: Record<string, string[]>): Promise<Seeded> {
  const project = await ok<{ id: number }>(await request.post("/api/projects", { data: { name, ...projectDates() } }));
  const seeded: Seeded = { projectId: project.id, phases: {}, tasks: {} };
  for (const [phaseName, titles] of Object.entries(phases)) {
    const phase = await ok<{ id: number }>(await request.post(`/api/projects/${project.id}/phases`, { data: { name: phaseName } }));
    seeded.phases[phaseName] = phase.id;
    for (const title of titles) {
      const task = await ok<{ id?: number; task?: { id: number } }>(
        await request.post(`/api/projects/${project.id}/tasks`, { data: { phaseId: phase.id, title } }),
      );
      seeded.tasks[title] = task.task?.id ?? task.id!;
    }
  }
  return seeded;
}

export async function addProjectMember(request: APIRequestContext, projectId: number, userId: number, role = "editor"): Promise<void> {
  await ok(await request.post(`/api/projects/${projectId}/members`, { data: { userId, role } }));
}

export async function myId(request: APIRequestContext): Promise<number> {
  return (await ok<{ id: number }>(await request.get("/api/auth/me"))).id;
}

// ---- Locators ----

/** A phase column on a canvas (project view, Personal Board, Team Board). */
export function phase(scope: Page | Locator, name: string): Locator {
  return scope.getByRole("region", { name: `Phase ${name}`, exact: true });
}

/** A top-level task card, found by its title. */
export function card(scope: Page | Locator, title: string): Locator {
  // A `has` locator is matched inside each card, so it must start from the page, not the scope.
  const page = "page" in scope ? scope.page() : scope;
  return scope.locator("li[data-card-id]").filter({ has: page.getByRole("button", { name: title, exact: true }) });
}

/**
 * A filter-bar chip (a tag or a member) in one of the bar's groups. Chips that don't fit the one-row
 * bar sit behind its "+N more" button (tags are workspace-wide, so reruns against the same stack
 * add up); this opens that list when the chip isn't in the bar.
 */
export async function filterChip(group: Locator, name: string): Promise<Locator> {
  const chip = group.getByRole("button", { name, exact: true });
  await expect(async () => {
    if (!(await chip.isVisible())) {
      const more = group.getByRole("button", { name: /^\d+ more / });
      if ((await more.isVisible()) && (await more.getAttribute("aria-expanded")) !== "true") await more.click();
    }
    await expect(chip).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  return chip;
}

/** The project view, which opens as a dialog over the roadmap. */
export async function openProject(page: Page, projectId: number, name: string): Promise<Locator> {
  await page.goto(`/projects/${projectId}`);
  const view = page.getByRole("dialog", { name });
  await expect(view.getByRole("tab", { name: "Phases" })).toBeVisible();
  return view;
}

/**
 * Picks an item from a card's right-click menu. A board that refetches (the live stream announcing
 * the last change) can re-render the card under an open menu, so opening and picking is retried.
 */
export async function cardMenu(page: Page, title: string, item: string): Promise<void> {
  const menu = page.getByRole("menu", { name: `Actions for ${title}` });
  await expect(async () => {
    if (!(await menu.isVisible())) await card(page, title).getByRole("button", { name: title, exact: true }).click({ button: "right" });
    await menu.getByRole("menuitem", { name: item, exact: true }).click({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
}

/** Renames a task on its card: right-click → Rename, type, Enter. Returns the title box. */
export async function renameInPlace(page: Page, title: string, newTitle: string): Promise<Locator> {
  await cardMenu(page, title, "Rename");
  // The card's title turns into a text box (the phase's new-task form has one by the same name).
  const box = page.locator("li[data-card-id]").getByRole("textbox", { name: "Task title" });
  await expect(box).toHaveValue(title);
  await expect(box).toBeFocused();
  await box.fill(newTitle);
  await box.press("Enter");
  return box;
}

// ---- Invitations ----

/**
 * Invites `email` from Settings → Invite people into the named workspaces, and returns the link
 * the page shows (this stack sends no mail, so the admin copies it).
 */
export async function inviteFromSettings(page: Page, email: string, workspaces: string[], projects: string[] = []): Promise<string> {
  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Invite people" });
  await section.getByRole("textbox", { name: "Email" }).fill(email);
  for (const w of workspaces) await section.getByRole("checkbox", { name: w, exact: true }).check();
  // Projects are offered once their workspace is ticked, as viewer unless changed.
  for (const p of projects) await section.getByRole("checkbox", { name: p, exact: true }).check();
  await section.getByRole("button", { name: "Create invitation" }).click();
  const link = section.getByRole("textbox", { name: "Invitation link (shown once):" });
  await expect(link).toHaveValue(/\/invite\/[\w-]+$/);
  const url = await link.inputValue();
  // The link carries the server's PUBLIC_URL; the test may reach the server by another origin.
  return new URL(url).pathname;
}

/** Opens an invitation in a new browser context and creates the account; returns the signed-in context. */
export async function acceptInvitation(browser: Browser, invitePath: string, email: string, name: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext(CONTEXT_OPTIONS);
  const page = await context.newPage();
  await page.goto(invitePath);
  await expect(page.getByText(email)).toBeVisible();
  await fillSignUp(page, name, USER_PASSWORD);
  await expect(page.getByRole("link", { name: `${name} Personal settings` })).toBeVisible();
  return { context, page };
}

/** Fills the accept-invitation form and submits it. */
export async function fillSignUp(page: Page, name: string, password: string): Promise<void> {
  await page.getByLabel("Your name").fill(name);
  await page.locator('input[autocomplete="new-password"]').first().fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
}

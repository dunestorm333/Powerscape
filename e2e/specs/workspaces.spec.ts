import { acceptInvitation, inviteFromSettings, seedProject, uniq, uniqEmail } from "../support/app";
import { expect, runInfo, test } from "../support/fixtures";

// The current workspace is kept per user on the server, so the switching is done by a person
// invited for this test alone: the admin, whom the other specs share, stays in Default.
test("an invitation into two workspaces, and switching between them", async ({ page, browser }) => {
  const { workspace } = runInfo();
  const project = uniq("Mural");

  // A project in Default, granted in the invitation, so the two roadmaps differ.
  await seedProject(page.request, project, { Plan: [] });
  const email = uniqEmail("wes");
  const invitePath = await inviteFromSettings(page, email, ["Default", workspace], [project]);

  const wes = await acceptInvitation(browser, invitePath, email, "Wes Switcher");
  const w = wes.page;
  await w.goto("/");
  await expect(w.getByRole("button", { name: "Workspace: Default. Switch workspace" })).toBeVisible();
  await expect(w.getByRole("listitem", { name: new RegExp(`^${project},`) })).toBeVisible();

  await w.getByRole("button", { name: /Switch workspace/ }).click();
  const menu = w.getByRole("menu", { name: "Workspaces" });
  await expect(menu.getByRole("menuitemradio", { name: "Default" })).toBeChecked();
  await menu.getByRole("menuitemradio", { name: workspace }).click();

  await expect(w.getByRole("button", { name: `Workspace: ${workspace}. Switch workspace` })).toBeVisible();
  await expect(w.getByRole("heading", { name: "No projects yet" })).toBeVisible();
  await expect(w.getByRole("listitem", { name: new RegExp(`^${project},`) })).toHaveCount(0);

  // The choice is kept on the server: a reload stays in the new workspace.
  await w.reload();
  await expect(w.getByRole("button", { name: `Workspace: ${workspace}. Switch workspace` })).toBeVisible();

  await w.getByRole("button", { name: /Switch workspace/ }).click();
  await w.getByRole("menu", { name: "Workspaces" }).getByRole("menuitemradio", { name: "Default" }).click();
  await expect(w.getByRole("button", { name: "Workspace: Default. Switch workspace" })).toBeVisible();
  await expect(w.getByRole("listitem", { name: new RegExp(`^${project},`) })).toBeVisible();

  await wes.context.close();
});

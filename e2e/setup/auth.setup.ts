import { expect, test as setup, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { acceptInvitation, fillSignUp, inviteFromSettings, myId, uniq, uniqEmail } from "../support/app";
import { ADMIN, ADMIN_STATE, AUTH_DIR, COMPOSE_PROJECT, CONTEXT_OPTIONS, MEMBER_STATE, RUN_INFO } from "../support/env";
import type { RunInfo } from "../support/fixtures";

// The steps build on each other (and change the admin's current workspace), so they run in order,
// before any spec.
setup.describe.configure({ mode: "serial" });

const info: Partial<RunInfo> = {};

/**
 * The bootstrap invitation: on an empty database the server logs a sign-up link for
 * INITIAL_ADMIN_EMAIL. E2E_ADMIN_INVITE_URL overrides reading it from the Compose logs.
 */
async function bootstrapInvitePath(): Promise<string | null> {
  if (process.env.E2E_ADMIN_INVITE_URL) return new URL(process.env.E2E_ADMIN_INVITE_URL).pathname;
  for (let attempt = 0; attempt < 6; attempt++) {
    let logs: string;
    try {
      logs = execFileSync("docker", ["compose", "-p", COMPOSE_PROJECT, "logs", "--no-color", "app"], { encoding: "utf8" });
    } catch {
      return null; // Not a Compose stack we can read: the admin must exist already.
    }
    const token = [...logs.matchAll(/Create the first admin account for \S+ at: \S*\/invite\/([\w-]+)/g)].pop()?.[1];
    if (token) return `/invite/${token}`;
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

setup("the first admin signs up from the bootstrap invitation", async ({ page }) => {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  // The bootstrap link stays valid until it is used; a rerun against a stack that already has its
  // admin signs in instead. (Probing the link, not the sign-in, spares the sign-in rate limit.)
  const invite = await bootstrapInvitePath();
  const pending = invite && (await page.request.get(`/api/auth/invitations/${invite.split("/").pop()}`)).ok();
  if (invite && pending) {
    await page.goto(invite);
    await expect(page.getByText(ADMIN.email)).toBeVisible();
    await fillSignUp(page, ADMIN.name, ADMIN.password);
  } else {
    await signIn(page, ADMIN.email, ADMIN.password);
  }
  await expect(page.getByRole("link", { name: `${ADMIN.name} Personal settings` })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Roadmap" })).toBeVisible();
  await page.context().storageState({ path: ADMIN_STATE });
});

setup("the admin creates a second workspace, then switches back", async ({ browser }) => {
  const context = await browser.newContext({ ...CONTEXT_OPTIONS, storageState: ADMIN_STATE });
  const page = await context.newPage();
  const workspace = uniq("Studio");

  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Workspaces" });
  await section.getByRole("textbox", { name: "New workspace" }).fill(workspace);
  await section.getByRole("button", { name: "Create workspace" }).click();
  await expect(section.getByRole("button", { name: `Rename ${workspace}` })).toBeVisible();
  // The server moves its creator into it (the open page shows that once it reloads).
  await page.reload();
  await expect(page.getByRole("button", { name: `Workspace: ${workspace}. Switch workspace` })).toBeVisible();

  // Every spec works in Default.
  await page.getByRole("button", { name: /Switch workspace/ }).click();
  await page.getByRole("menu", { name: "Workspaces" }).getByRole("menuitemradio", { name: "Default" }).click();
  await expect(page.getByRole("button", { name: "Workspace: Default. Switch workspace" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Workspace: Default. Switch workspace" })).toBeVisible();

  info.workspace = workspace;
  await context.close();
});

setup("the admin invites a member, who accepts the invitation", async ({ browser }) => {
  const admin = await browser.newContext({ ...CONTEXT_OPTIONS, storageState: ADMIN_STATE });
  const page = await admin.newPage();
  const email = uniqEmail("bea");
  // Unique per run, so a rerun against the same stack can tell this Bea from earlier ones.
  const name = `Bea ${email.split("@")[0]!.slice(-4)}`;

  const invitePath = await inviteFromSettings(page, email, ["Default"]);
  // The pending invitation is listed until it is accepted.
  await expect(page.getByRole("button", { name: `Revoke invitation for ${email}` })).toBeVisible();

  const member = await acceptInvitation(browser, invitePath, email, name);
  await member.context.storageState({ path: MEMBER_STATE });
  info.member = { id: await myId(member.page.request), name, email };
  fs.writeFileSync(RUN_INFO, JSON.stringify(info));

  // The new account shows under People, and the link can't be used twice.
  await page.reload();
  await expect(page.getByRole("region", { name: "People" }).getByText(email)).toBeVisible();
  await expect(page.getByRole("button", { name: `Revoke invitation for ${email}` })).toHaveCount(0);
  await member.page.goto(invitePath);
  await expect(member.page.getByRole("heading", { name: "Invitation not valid" })).toBeVisible();

  await member.context.close();
  await admin.close();
});

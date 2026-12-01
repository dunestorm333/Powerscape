import { expect, test } from "../support/fixtures";
import { USER_PASSWORD } from "../support/env";

test.describe("signing in", () => {
  // These start signed out.
  test.use({ storageState: { cookies: [], origins: [] } });

  test("a signed-out visitor is sent to sign in, and a wrong password is refused", async ({ page, member }) => {
    await page.goto("/backlog");
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

    await page.getByLabel("Email").fill(member.info.email);
    await page.getByLabel("Password").fill("not-the-password-123");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toHaveText("Invalid email or password");
    await expect(page).toHaveURL(/\/login/);
  });

  test("signing in, then out", async ({ page, member }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(member.info.email);
    await page.getByLabel("Password").fill(USER_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page.getByRole("link", { name: `${member.info.name} Personal settings` })).toBeVisible();
    // A member is no admin: Settings has no invitations for them.
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
    await expect(page.getByRole("region", { name: "Invite people" })).toHaveCount(0);

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);
  });
});

import { defineConfig, devices } from "@playwright/test";
import { ADMIN_STATE, BASE_URL } from "./support/env";

/**
 * End-to-end tests against the production Docker image (see e2e/README.md).
 * `npm run e2e` builds and starts the stack, runs this and tears it down; `npm run e2e:run`
 * runs it against a stack that is already up (E2E_BASE_URL, default http://localhost:28080).
 */
export default defineConfig({
  testDir: ".",
  testMatch: ["specs/**/*.spec.ts", "setup/**/*.setup.ts"],
  outputDir: "test-results",
  // Each spec file gets its own projects, so files run side by side; tests in a file run in order.
  fullyParallel: false,
  workers: process.env.E2E_WORKERS ? Number(process.env.E2E_WORKERS) : 4,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: {
    baseURL: BASE_URL,
    // Wide enough that the one-row filter bars keep their chips out of the "+N more" list.
    viewport: { width: 1600, height: 1000 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    actionTimeout: 15_000,
  },
  projects: [
    // Signs up the first admin from the bootstrap invitation and invites a second user.
    { name: "setup", testMatch: "setup/**/*.setup.ts", use: { ...devices["Desktop Chrome"], viewport: { width: 1600, height: 1000 } } },
    {
      name: "chromium",
      testMatch: "specs/**/*.spec.ts",
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1600, height: 1000 }, storageState: ADMIN_STATE },
    },
  ],
});

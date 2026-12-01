import { test as base, type BrowserContext, type Page } from "@playwright/test";
import fs from "node:fs";
import { CONTEXT_OPTIONS, MEMBER_STATE, RUN_INFO } from "./env";

export interface MemberInfo {
  id: number;
  name: string;
  email: string;
}

/** What the setup project made, for the specs. */
export interface RunInfo {
  /** The second person, invited into Default. */
  member: MemberInfo;
  /** A second workspace (the admin is switched back to Default after creating it). */
  workspace: string;
}

export function runInfo(): RunInfo {
  return JSON.parse(fs.readFileSync(RUN_INFO, "utf8")) as RunInfo;
}

/**
 * `page` is the admin (the project's default storage state). `member` is the second person,
 * signed in in a browser context of their own.
 */
export const test = base.extend<{ member: { info: MemberInfo; context: BrowserContext; page: Page } }>({
  member: async ({ browser }, use) => {
    const context = await browser.newContext({ ...CONTEXT_OPTIONS, storageState: MEMBER_STATE });
    const page = await context.newPage();
    await use({ info: runInfo().member, context, page });
    await context.close();
  },
});

export { expect } from "@playwright/test";

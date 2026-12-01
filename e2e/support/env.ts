import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Where the app under test runs. `npm run e2e` starts it on 127.0.0.1:${E2E_PORT:-28080}. */
export const BASE_URL = process.env.E2E_BASE_URL ?? `http://localhost:${process.env.E2E_PORT ?? "28080"}`;

/** For contexts a test opens itself (a second person), which don't get the config's `use` options. */
export const CONTEXT_OPTIONS = { baseURL: BASE_URL, viewport: { width: 1600, height: 1000 } };

/** The Compose project the stack runs under; the bootstrap invitation is read from its app logs. */
export const COMPOSE_PROJECT = process.env.E2E_COMPOSE_PROJECT ?? "ps-e2e";

/**
 * The first admin. The e2e Compose file sets INITIAL_ADMIN_EMAIL to this address; the password is
 * chosen when the bootstrap invitation is accepted, so a rerun against the same stack signs in.
 */
export const ADMIN = {
  email: process.env.E2E_ADMIN_EMAIL ?? "admin@e2e.test",
  password: process.env.E2E_ADMIN_PASSWORD ?? "e2e-Admin-password-1",
  name: "Ada Admin",
};

/** The password every invited test user signs up with. */
export const USER_PASSWORD = "e2e-Member-password-1";

export const AUTH_DIR = path.join(here, "..", ".auth");
export const ADMIN_STATE = path.join(AUTH_DIR, "admin.json");
export const MEMBER_STATE = path.join(AUTH_DIR, "member.json");
/** What the setup project made (see RunInfo in fixtures.ts). */
export const RUN_INFO = path.join(AUTH_DIR, "run-info.json");

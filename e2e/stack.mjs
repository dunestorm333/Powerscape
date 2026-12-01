#!/usr/bin/env node
// Runs the E2E stack: the production image (built from the Dockerfile) and Postgres, under their
// own Compose project and loopback port, so a dev stack on 8080/5432 is never touched.
//   node e2e/stack.mjs up      build, start and wait until healthy (a fresh, empty database)
//   node e2e/stack.mjs down    stop and delete the containers and volumes
//   node e2e/stack.mjs logs    print the app's logs
//   node e2e/stack.mjs test    up, run Playwright (extra arguments are passed on), down
// E2E_KEEP=1 leaves the stack running after `test`; E2E_PORT and E2E_COMPOSE_PROJECT pick the
// port (28080) and project name (ps-e2e).
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const project = process.env.E2E_COMPOSE_PROJECT ?? "ps-e2e";
const env = {
  ...process.env,
  // Throwaway values for a throwaway stack; the prod Compose file requires both.
  POSTGRES_PASSWORD: process.env.E2E_POSTGRES_PASSWORD ?? "e2e-only-password",
  SESSION_SECRET: process.env.E2E_SESSION_SECRET ?? "e2e-only-session-secret-0123456789abcdef0123456789",
};

function compose(...args) {
  return spawnSync(
    "docker",
    ["compose", "-p", project, "-f", "docker-compose.prod.yml", "-f", "e2e/docker-compose.e2e.yml", ...args],
    { cwd: root, env, stdio: "inherit" },
  ).status;
}

function up() {
  // Always from an empty database: the bootstrap invitation only exists before the first user.
  compose("down", "-v", "--remove-orphans");
  const status = compose("up", "-d", "--build", "--wait");
  if (status !== 0) {
    compose("logs");
    process.exit(status ?? 1);
  }
}

const [command = "test", ...rest] = process.argv.slice(2);
switch (command) {
  case "up":
    up();
    break;
  case "down":
    process.exit(compose("down", "-v", "--remove-orphans") ?? 1);
    break;
  case "logs":
    process.exit(compose("logs", "app") ?? 1);
    break;
  case "test": {
    up();
    const run = spawnSync("npx", ["playwright", "test", "-c", "e2e", ...rest], { cwd: root, env, stdio: "inherit" });
    if (run.status !== 0) compose("logs", "--tail", "200", "app");
    if (process.env.E2E_KEEP !== "1") compose("down", "-v", "--remove-orphans");
    process.exit(run.status ?? 1);
    break;
  }
  default:
    console.error(`Unknown command "${command}": use up, down, logs or test`);
    process.exit(2);
}

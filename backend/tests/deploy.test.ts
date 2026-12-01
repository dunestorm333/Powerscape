/**
 * The production Compose stack, as the README deploys it (`docker compose -f docker-compose.prod.yml`,
 * a standalone file): the app is published, Postgres stays inside the Compose network.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../", import.meta.url));
const PROD = "docker-compose.prod.yml";

/**
 * Each service's `ports` entries, read straight from a Compose file. Not a YAML parser: enough for
 * block-style `services: <name>: ports: - "..."` as our Compose files write them, so the check runs
 * where Docker isn't installed. A flow-style `ports: [...]` is refused rather than misread.
 */
function portsInFile(file: string): Record<string, string[]> {
  const services: Record<string, string[]> = {};
  let inServices = false;
  let serviceIndent = -1;
  let service: string | null = null;
  let portsIndent = -1;
  for (const raw of readFileSync(root + file, "utf8").split("\n")) {
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (indent === 0) {
      inServices = line === "services:";
      service = null;
      continue;
    }
    if (!inServices) continue;
    if (serviceIndent < 0) serviceIndent = indent;
    if (indent === serviceIndent) {
      service = line.replace(/:$/, "");
      services[service] = [];
      portsIndent = -1;
      continue;
    }
    if (!service) continue;
    if (portsIndent >= 0 && indent > portsIndent && line.startsWith("- ")) {
      services[service]!.push(line.slice(2).replace(/^["']|["']$/g, ""));
      continue;
    }
    portsIndent = -1;
    const ports = /^ports:\s*(.*)$/.exec(line);
    if (ports) {
      if (ports[1]) throw new Error(`${file}: write ${service}'s ports as a block list`);
      portsIndent = indent;
    }
  }
  return services;
}

/** The fully resolved configuration, from Docker Compose itself, or null without Docker. */
function composeConfig(...files: string[]): { services: Record<string, { ports?: { published?: string; target: number }[] }> } | null {
  const result = spawnSync("docker", ["compose", ...files.flatMap((f) => ["-f", f]), "--env-file", "/dev/null", "config", "--format", "json"], {
    cwd: root,
    encoding: "utf8",
    // Only what the files require, so the developer's own environment doesn't change the answer.
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", POSTGRES_PASSWORD: "test", SESSION_SECRET: "x".repeat(32) },
  });
  if (result.error || result.status !== 0) return null;
  return JSON.parse(result.stdout) as ReturnType<typeof composeConfig>;
}

const hasDocker = spawnSync("docker", ["compose", "version"], { encoding: "utf8" }).status === 0;

describe("the production Compose file", () => {
  it("publishes the app on 8080 and no Postgres port", () => {
    const ports = portsInFile(PROD);
    expect(Object.keys(ports).sort()).toEqual(["app", "postgres"]);
    expect(ports.postgres).toEqual([]);
    expect(ports.app).toEqual(["8080:8080"]);
  });

  it.skipIf(!hasDocker)("resolves, in Docker Compose, to the app on 8080 and no Postgres port", () => {
    const config = composeConfig(PROD);
    expect(config).not.toBeNull();
    expect(config!.services.postgres!.ports ?? []).toEqual([]);
    expect(config!.services.app!.ports).toEqual([expect.objectContaining({ published: "8080", target: 8080 })]);
  });
});

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from "node:zlib";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { pickEncoding } from "../src/compression.js";
import { loadConfig } from "../src/config.js";
import { bootstrap, createProject, TEST_MAIL_SETTINGS } from "./helpers.js";
import { freshDatabase } from "./db.js";

let app: FastifyInstance;
let admin: string;

const SCRIPT = `console.log(${JSON.stringify("x".repeat(4000))});`;

beforeEach(async () => {
  const db = await freshDatabase();
  // A built frontend: index.html and a hashed asset with its .br and .gz copies.
  const staticDir = mkdtempSync(join(tmpdir(), "powerscape-static-"));
  mkdirSync(join(staticDir, "assets"));
  writeFileSync(join(staticDir, "index.html"), `<!doctype html><script src="/assets/index-abc123.js"></script>`);
  writeFileSync(join(staticDir, "assets", "index-abc123.js"), SCRIPT);
  writeFileSync(join(staticDir, "assets", "index-abc123.js.br"), brotliCompressSync(SCRIPT));
  writeFileSync(join(staticDir, "assets", "index-abc123.js.gz"), gzipSync(SCRIPT));
  const config = {
    ...loadConfig({ NODE_ENV: "test" }),
    bcryptCost: 4,
    publicUrl: "http://localhost:8080",
    storageDir: mkdtempSync(join(tmpdir(), "powerscape-images-")),
    mail: TEST_MAIL_SETTINGS,
    staticDir,
  };
  app = await buildApp(config, db, false);
  const ctx = await bootstrap({ app, mail: { sent: [] } as never }, db);
  admin = ctx.admin;
  // Enough projects for a list well over the compression threshold.
  for (let i = 0; i < 12; i++) await createProject(ctx, admin, `Project with a fairly long name ${i}`, "2030-01-07", "2030-03-29");
});
afterEach(async () => {
  await app.close();
});

describe("static files", () => {
  it("sends a hashed asset precompressed and cacheable for good", async () => {
    const br = await app.inject({ method: "GET", url: "/assets/index-abc123.js", headers: { "accept-encoding": "gzip, deflate, br" } });
    expect(br.statusCode).toBe(200);
    expect(br.headers["content-encoding"]).toBe("br");
    expect(br.headers["content-type"]).toMatch(/javascript/);
    expect(br.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(br.headers.vary).toMatch(/accept-encoding/i);
    expect(brotliDecompressSync(br.rawPayload).toString()).toBe(SCRIPT);

    const gz = await app.inject({ method: "GET", url: "/assets/index-abc123.js", headers: { "accept-encoding": "gzip" } });
    expect(gz.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(gz.rawPayload).toString()).toBe(SCRIPT);

    const plain = await app.inject({ method: "GET", url: "/assets/index-abc123.js" });
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.body).toBe(SCRIPT);
  });

  it("has the browser check index.html on every load, on a client-side route too", async () => {
    for (const url of ["/", "/projects/1"]) {
      const res = await app.inject({ method: "GET", url, headers: { "accept-encoding": "br" } });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain("/assets/index-abc123.js");
      expect(res.headers["cache-control"]).toBe("no-cache");
    }
  });
});

describe("API responses", () => {
  it("are compressed for a client that accepts it, and the same JSON", async () => {
    const plain = await app.inject({ method: "GET", url: "/api/projects", headers: { cookie: admin } });
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.rawPayload.length).toBeGreaterThan(1024);

    const br = await app.inject({ method: "GET", url: "/api/projects", headers: { cookie: admin, "accept-encoding": "gzip, br" } });
    expect(br.headers["content-encoding"]).toBe("br");
    expect(br.headers.vary).toMatch(/accept-encoding/i);
    expect(br.rawPayload.length).toBeLessThan(plain.rawPayload.length / 3);
    expect(JSON.parse(brotliDecompressSync(br.rawPayload).toString())).toEqual(plain.json());

    const gz = await app.inject({ method: "GET", url: "/api/projects", headers: { cookie: admin, "accept-encoding": "gzip" } });
    expect(gz.headers["content-encoding"]).toBe("gzip");
    expect(JSON.parse(gunzipSync(gz.rawPayload).toString())).toEqual(plain.json());
  });

  it("leaves small answers alone", async () => {
    const res = await app.inject({ method: "GET", url: "/api/health", headers: { "accept-encoding": "br" } });
    expect(res.headers["content-encoding"]).toBeUndefined();
  });
});

describe("pickEncoding", () => {
  it("prefers brotli, then gzip, honouring q=0", () => {
    expect(pickEncoding("gzip, deflate, br")).toBe("br");
    expect(pickEncoding("gzip;q=1.0, br;q=0")).toBe("gzip");
    expect(pickEncoding("identity")).toBeNull();
    expect(pickEncoding("*")).toBe("br");
    expect(pickEncoding("*;q=0, gzip")).toBe("gzip");
    expect(pickEncoding(undefined)).toBeNull();
  });
});

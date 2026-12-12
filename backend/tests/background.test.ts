import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MeDTO } from "@powerscape/shared";
import { as, createUser, setup, type TestContext } from "./helpers.js";

let ctx: TestContext;
let member: { cookie: string; id: number };

beforeEach(async () => {
  ctx = await setup();
  member = await createUser(ctx, "member@example.com");
});
afterEach(async () => {
  await ctx.app.close();
});

// A real 1x1 PNG, so the server's own type sniffing accepts it.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>');

const upload = (payload: Buffer, cookie = member.cookie) =>
  as(ctx, cookie, { method: "PUT", url: "/api/auth/me/background", payload, headers: { "content-type": "application/octet-stream" } });
const me = async (cookie = member.cookie) => (await as(ctx, cookie, { method: "GET", url: "/api/auth/me" })).json() as MeDTO;

describe("board backgrounds", () => {
  it("starts with none", async () => {
    expect((await me()).backgroundUrl).toBeNull();
  });

  it("stores the user's upload and serves it to them alone", async () => {
    const res = await upload(PNG);
    expect(res.statusCode).toBe(200);
    const url = (res.json() as MeDTO).backgroundUrl!;
    expect(url).toMatch(/^\/api\/backgrounds\/[0-9a-f-]+\.png$/);
    expect((await me()).backgroundUrl).toBe(url);

    const img = await as(ctx, member.cookie, { method: "GET", url });
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toContain("image/png");
    expect(Buffer.compare(img.rawPayload as Buffer, PNG)).toBe(0);

    // Someone else's background is not theirs to fetch, nor anyone's signed out.
    expect((await as(ctx, ctx.admin, { method: "GET", url })).statusCode).toBe(404);
    expect((await as(ctx, "", { method: "GET", url })).statusCode).toBe(401);
    expect((await me(ctx.admin)).backgroundUrl).toBeNull();
  });

  it("replacing or removing it stops serving the old one", async () => {
    const first = ((await upload(PNG)).json() as MeDTO).backgroundUrl!;
    const second = ((await upload(PNG)).json() as MeDTO).backgroundUrl!;
    expect(second).not.toBe(first);
    expect((await as(ctx, member.cookie, { method: "GET", url: first })).statusCode).toBe(404);

    const cleared = await as(ctx, member.cookie, { method: "DELETE", url: "/api/auth/me/background" });
    expect((cleared.json() as MeDTO).backgroundUrl).toBeNull();
    expect((await as(ctx, member.cookie, { method: "GET", url: second })).statusCode).toBe(404);
  });

  it("refuses SVGs, files that aren't images, empty files and files over 5 MB", async () => {
    expect((await upload(SVG)).statusCode).toBe(400);
    expect((await upload(Buffer.from("<html><script>alert(1)</script></html>"))).statusCode).toBe(400);
    expect((await upload(Buffer.alloc(0))).statusCode).toBe(400);
    expect((await upload(Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]))).statusCode).toBe(400);
    expect((await upload(PNG, "")).statusCode).toBe(401);
  });

  it("never serves anything but the user's current background", async () => {
    expect((await as(ctx, member.cookie, { method: "GET", url: "/api/backgrounds/..%2F..%2Fsecret.png" })).statusCode).toBe(404);
    expect((await as(ctx, member.cookie, { method: "GET", url: "/api/backgrounds/00000000-0000-0000-0000-000000000000.png" })).statusCode).toBe(404);
  });

  it("can be switched off and on again without losing the image", async () => {
    const url = ((await upload(PNG)).json() as MeDTO).backgroundUrl!;
    expect((await me()).backgroundEnabled).toBe(true);
    const off = await as(ctx, member.cookie, { method: "PATCH", url: "/api/auth/me", payload: { backgroundEnabled: false } });
    expect(off.statusCode).toBe(200);
    expect((off.json() as MeDTO).backgroundEnabled).toBe(false);
    expect((off.json() as MeDTO).backgroundUrl).toBe(url);
    expect((await as(ctx, member.cookie, { method: "GET", url })).statusCode).toBe(200);
    const on = await as(ctx, member.cookie, { method: "PATCH", url: "/api/auth/me", payload: { backgroundEnabled: true } });
    expect((on.json() as MeDTO).backgroundEnabled).toBe(true);
  });

  it("switches the background back on when a new image is uploaded", async () => {
    await upload(PNG);
    await as(ctx, member.cookie, { method: "PATCH", url: "/api/auth/me", payload: { backgroundEnabled: false } });
    const res = await upload(PNG);
    expect((res.json() as MeDTO).backgroundEnabled).toBe(true);
  });
});

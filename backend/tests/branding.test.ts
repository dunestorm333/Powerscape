import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppConfigDTO, BrandingDTO } from "@powerscape/shared";
import { as, createUser, memberOf, setup, waitForMails, type TestContext } from "./helpers.js";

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
const SVG = Buffer.from('<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>');

const config = async () => (await as(ctx, "", { method: "GET", url: "/api/config" })).json() as AppConfigDTO;
const rename = (appName: string | null, cookie = ctx.admin) => as(ctx, cookie, { method: "PATCH", url: "/api/branding", payload: { appName } });
const upload = (variant: string, payload: Buffer, cookie = ctx.admin) =>
  as(ctx, cookie, { method: "PUT", url: `/api/branding/logos/${variant}`, payload, headers: { "content-type": "application/octet-stream" } });

describe("custom branding", () => {
  it("starts with the defaults, which anyone can read before signing in", async () => {
    expect((await config()).branding).toEqual({ appName: null, logoUrl: null, logoLightUrl: null });
  });

  it("lets the Global Admin rename the app, trimmed, and a blank name puts the default back", async () => {
    const res = await rename("  Acme Plans ");
    expect(res.statusCode).toBe(200);
    expect((res.json() as BrandingDTO).appName).toBe("Acme Plans");
    expect((await config()).branding.appName).toBe("Acme Plans");

    expect(((await rename("   ")).json() as BrandingDTO).appName).toBeNull();
    expect((await config()).branding.appName).toBeNull();
  });

  it("refuses a name that is too long", async () => {
    expect((await rename("x".repeat(41))).statusCode).toBe(400);
  });

  it("is the Global Admin's alone", async () => {
    expect((await rename("Mine", member.cookie)).statusCode).toBe(403);
    expect((await upload("main", PNG, member.cookie)).statusCode).toBe(403);
    expect((await as(ctx, member.cookie, { method: "DELETE", url: "/api/branding/logos/main" })).statusCode).toBe(403);
    expect((await rename("Mine", "")).statusCode).toBe(401);
  });

  it("stores a logo in each slot and serves it to anyone", async () => {
    const main = (await upload("main", PNG)).json() as BrandingDTO;
    expect(main.logoUrl).toMatch(/^\/api\/branding\/logos\/[0-9a-f-]+\.png$/);
    expect(main.logoLightUrl).toBeNull();
    const both = (await upload("light", SVG)).json() as BrandingDTO;
    expect(both.logoUrl).toBe(main.logoUrl);
    expect(both.logoLightUrl).toMatch(/\.svg$/);

    const png = await as(ctx, "", { method: "GET", url: both.logoUrl! });
    expect(png.statusCode).toBe(200);
    expect(png.headers["content-type"]).toContain("image/png");
    expect(Buffer.compare(png.rawPayload as Buffer, PNG)).toBe(0);
    const svg = await as(ctx, "", { method: "GET", url: both.logoLightUrl! });
    expect(svg.headers["content-type"]).toContain("image/svg+xml");
    // An SVG opened on its own can't run script.
    expect(svg.headers["content-security-policy"]).toContain("sandbox");
  });

  it("replacing or removing a logo stops serving the old one", async () => {
    const first = ((await upload("main", PNG)).json() as BrandingDTO).logoUrl!;
    const second = ((await upload("main", PNG)).json() as BrandingDTO).logoUrl!;
    expect(second).not.toBe(first);
    expect((await as(ctx, "", { method: "GET", url: first })).statusCode).toBe(404);

    const cleared = await as(ctx, ctx.admin, { method: "DELETE", url: "/api/branding/logos/main" });
    expect((cleared.json() as BrandingDTO).logoUrl).toBeNull();
    expect((await as(ctx, "", { method: "GET", url: second })).statusCode).toBe(404);
  });

  it("refuses files that aren't images, empty files and unknown slots", async () => {
    expect((await upload("main", Buffer.from("<html><script>alert(1)</script></html>"))).statusCode).toBe(400);
    expect((await upload("main", Buffer.alloc(0))).statusCode).toBe(400);
    expect((await upload("other", PNG)).statusCode).toBe(400);
    expect((await upload("main", Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]))).statusCode).toBe(400);
  });

  it("never serves anything but a current logo", async () => {
    expect((await as(ctx, "", { method: "GET", url: "/api/branding/logos/..%2F..%2Fsecret.png" })).statusCode).toBe(404);
    expect((await as(ctx, "", { method: "GET", url: "/api/branding/logos/00000000-0000-0000-0000-000000000000.png" })).statusCode).toBe(404);
  });

  it("names the app in emails by its custom name", async () => {
    await rename("Acme <Plans>");
    const sent = ctx.mail.sent.length;
    await as(ctx, ctx.admin, { method: "POST", url: "/api/invitations", payload: { email: "new@example.com", workspaces: await memberOf(ctx) } });
    await waitForMails(ctx.mail, sent + 1);
    const mail = ctx.mail.sent.at(-1)!;
    expect(mail.subject).toBe("Acme <Plans> — you're invited");
    expect(mail.text).toContain("Acme <Plans>");
    expect(mail.html).toContain("Acme &lt;Plans&gt;");
    expect(mail.html).not.toContain("Powerscape");
  });

  describe("the logo in emails", () => {
    const invite = async (email: string) => {
      const sent = ctx.mail.sent.length;
      await as(ctx, ctx.admin, { method: "POST", url: "/api/invitations", payload: { email, workspaces: await memberOf(ctx) } });
      await waitForMails(ctx.mail, sent + 1);
      return ctx.mail.sent.at(-1)!;
    };

    it("shows no logo while the default branding is in use", async () => {
      const mail = await invite("a@example.com");
      expect(mail.html).not.toContain("<img");
      expect(mail.attachments).toBeUndefined();
    });

    it("carries the custom logo inside the message, named by the app's name", async () => {
      await rename("Acme");
      expect((await upload("main", PNG)).statusCode).toBe(200);
      const mail = await invite("b@example.com");
      expect(mail.html).toContain(`<img src="cid:app-logo" alt="Acme"`);
      expect(mail.attachments).toHaveLength(1);
      expect(mail.attachments![0]).toMatchObject({ cid: "app-logo", contentType: "image/png", filename: "logo.png" });
      expect(mail.attachments![0].content.equals(PNG)).toBe(true);
    });

    it("prefers the light-header version, as emails are light", async () => {
      const light = Buffer.concat([PNG, Buffer.from([1])]);
      await upload("main", PNG);
      await upload("light", light);
      const mail = await invite("c@example.com");
      expect(mail.attachments![0].content.equals(light)).toBe(true);
    });

    it("leaves out an SVG logo, which most mail clients can't show, falling back to the other version", async () => {
      await upload("light", SVG);
      expect((await invite("d@example.com")).attachments).toBeUndefined();
      await upload("main", PNG);
      expect((await invite("e@example.com")).attachments![0].content.equals(PNG)).toBe(true);
    });
  });
});

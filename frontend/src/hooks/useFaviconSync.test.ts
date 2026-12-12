// @vitest-environment jsdom
/*
 * The favicon follows the custom logo: every icon link points at it, and removing the logo puts
 * the Powerscape icons (and their types) back.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { applyFavicon } from "./useFaviconSync";

beforeEach(() => {
  document.head.innerHTML = `
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
    <link rel="icon" type="image/png" sizes="256x256" href="/app-icon.png" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />`;
});

const links = () => [...document.querySelectorAll("link")].map((l) => [l.getAttribute("href"), l.getAttribute("type")]);

describe("the favicon", () => {
  it("points every icon at the custom logo, with no stale type", () => {
    applyFavicon("/api/branding/logos/abc.svg");
    expect(links()).toEqual([
      ["/api/branding/logos/abc.svg", null],
      ["/api/branding/logos/abc.svg", null],
      ["/api/branding/logos/abc.svg", null],
    ]);
  });

  it("goes back to the Powerscape icons when the logo is removed", () => {
    applyFavicon("/api/branding/logos/abc.svg");
    applyFavicon(null);
    expect(links()).toEqual([
      ["/favicon-32.png", "image/png"],
      ["/app-icon.png", "image/png"],
      ["/apple-touch-icon.png", null],
    ]);
  });

  it("leaves the defaults alone without a custom logo", () => {
    applyFavicon(null);
    expect(links()[0]).toEqual(["/favicon-32.png", "image/png"]);
  });
});

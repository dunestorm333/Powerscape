// @vitest-environment jsdom
/*
 * The content area starts below the header and past the floating sidebar's gap, so the project
 * focus view and the Pinned fly-in leave the gap empty rather than covering it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { contentRect } from "./contentArea";

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function box(attr: string, rect: Partial<DOMRect>, style = "") {
  const el = document.createElement("div");
  el.setAttribute(attr, "");
  el.setAttribute("style", style);
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}), ...rect });
  document.body.append(el);
}

describe("contentRect", () => {
  it("starts past the sidebar's right margin", () => {
    box("data-app-header", { bottom: 50 });
    box("data-app-sidebar", { right: 248 }, "margin-right: 8px");
    expect(contentRect()).toEqual({ left: 256, top: 50, width: window.innerWidth - 256, height: window.innerHeight - 50 });
  });

  it("is the whole window without a header or sidebar", () => {
    expect(contentRect()).toEqual({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
  });
});

// @vitest-environment jsdom
/* The running version at the bottom of the sidebar, from the one APP_VERSION constant. */
import { APP_VERSION } from "@powerscape/shared";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AppVersion } from "./AppShell";

afterEach(cleanup);

describe("the sidebar's version label", () => {
  it("shows the version as text in the expanded sidebar", () => {
    const { container } = render(<AppVersion collapsed={false} />);
    expect(APP_VERSION).toBe("0.11.1.0");
    expect(container.querySelector("[data-app-version]")!.textContent).toBe("v0.11.1.0");
  });

  it("shows no text on the collapsed rail, only a tooltip", () => {
    const { container } = render(<AppVersion collapsed />);
    const strip = container.querySelector("[data-app-version]")!;
    expect(strip.textContent).toBe("");
    expect(strip.getAttribute("title")).toBe("Powerscape v0.11.1.0");
  });
});

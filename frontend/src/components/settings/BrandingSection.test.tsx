// @vitest-environment jsdom
/*
 * Settings > Global > Branding: the Global Admin renames the app and uploads or removes logos;
 * each change updates the shared config at once, so every logo and name follows. The sign-in
 * layout and the logo show the custom branding, the light logo falling back to the main one.
 */
import type { AppConfigDTO, BrandingDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../../api/endpoints";
import { appConfigQuery } from "../../queries/useAppConfig";
import { AppLogo } from "../shared/AppLogo";
import { BrandingSection } from "./BrandingSection";

let qc: QueryClient;

function withConfig(branding: BrandingDTO) {
  qc.setQueryData(appConfigQuery.queryKey, { env: "production", mailEnabled: false, branding });
}
const config = () => qc.getQueryData<AppConfigDTO>(appConfigQuery.queryKey)!;
const show = (ui: ReactNode) => render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(api.endpoints, "appConfig").mockImplementation(() => new Promise(() => {}));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the Branding section", () => {
  it("saves a new name and puts it in the config", async () => {
    withConfig({ appName: null, logoUrl: null, logoLightUrl: null });
    const update = vi.spyOn(api.endpoints, "updateBranding").mockResolvedValue({ appName: "Acme Plans", logoUrl: null, logoLightUrl: null });
    show(<BrandingSection />);
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toHaveProperty("disabled", true);

    fireEvent.change(screen.getByLabelText(/App name/), { target: { value: "  Acme Plans " } });
    fireEvent.click(save);
    await waitFor(() => expect(config().branding.appName).toBe("Acme Plans"));
    expect(update).toHaveBeenCalledWith("Acme Plans");
  });

  it("resets a custom name to the default", async () => {
    withConfig({ appName: "Acme Plans", logoUrl: null, logoLightUrl: null });
    const update = vi.spyOn(api.endpoints, "updateBranding").mockResolvedValue({ appName: null, logoUrl: null, logoLightUrl: null });
    show(<BrandingSection />);
    fireEvent.click(screen.getByRole("button", { name: /Reset/ }));
    await waitFor(() => expect(config().branding.appName).toBeNull());
    expect(update).toHaveBeenCalledWith(null);
  });

  it("uploads a logo into its slot and removes it again", async () => {
    withConfig({ appName: null, logoUrl: null, logoLightUrl: null });
    const withLogo = { appName: null, logoUrl: "/api/branding/logos/a.png", logoLightUrl: null };
    const upload = vi.spyOn(api, "uploadLogo").mockResolvedValue(withLogo);
    const remove = vi.spyOn(api.endpoints, "removeLogo").mockResolvedValue({ ...withLogo, logoUrl: null });
    show(<BrandingSection />);

    const file = new File(["png"], "logo.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Upload logo"), { target: { files: [file] } });
    await waitFor(() => expect(config().branding.logoUrl).toBe("/api/branding/logos/a.png"));
    expect(upload).toHaveBeenCalledWith("main", file);
    expect((await screen.findByAltText("Logo preview")).getAttribute("src")).toBe("/api/branding/logos/a.png");

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(config().branding.logoUrl).toBeNull());
    expect(remove).toHaveBeenCalledWith("main");
  });
});

describe("the app logo", () => {
  const sources = (container: HTMLElement) =>
    [...container.querySelectorAll("img")].map((img) => [img.dataset.appIcon, img.getAttribute("src")]);

  it("is the Powerscape icon without a custom logo", () => {
    withConfig({ appName: null, logoUrl: null, logoLightUrl: null });
    const { container } = show(<AppLogo size="header" />);
    expect(sources(container)).toEqual([
      ["on-dark", "/app-icon.png"],
      ["on-light", "/app-icon-light.png"],
    ]);
  });

  it("uses the main logo on light headers too when there is no light version", () => {
    withConfig({ appName: null, logoUrl: "/api/branding/logos/a.png", logoLightUrl: null });
    const { container } = show(<AppLogo size="header" />);
    expect(sources(container)).toEqual([
      ["on-dark", "/api/branding/logos/a.png"],
      ["on-light", "/api/branding/logos/a.png"],
    ]);
  });

  it("uses the light version on light headers, and falls back to the default if a logo fails to load", () => {
    withConfig({ appName: null, logoUrl: "/api/branding/logos/a.png", logoLightUrl: "/api/branding/logos/b.svg" });
    const { container } = show(<AppLogo size="auth" />);
    expect(sources(container)[1]).toEqual(["on-light", "/api/branding/logos/b.svg"]);
    fireEvent.error(container.querySelectorAll("img")[0]!);
    expect(sources(container)[0]).toEqual(["on-dark", "/app-icon.png"]);
  });
});

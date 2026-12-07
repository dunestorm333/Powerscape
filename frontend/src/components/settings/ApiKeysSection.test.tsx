// @vitest-environment jsdom
/*
 * Profile > API keys lists the user's keys, creates one (showing its token once, with
 * Copy and the MCP endpoint) and revokes one after a confirm. The API is the real `endpoints`
 * object with its API-key calls spied.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { endpoints, type ApiKeyDTO } from "../../api/endpoints";
import { ApiKeysSection, MAX_API_KEYS, mcpConfigSnippet } from "./ApiKeysSection";

const KEY: ApiKeyDTO = {
  id: 1,
  name: "Laptop",
  prefix: "psk_abc",
  readOnly: true,
  createdAt: "2026-10-01T10:00:00.000Z",
  lastUsedAt: null,
  expiresAt: null,
};

let listKeys: MockInstance<typeof endpoints.apiKeys>;
let createKey: MockInstance<typeof endpoints.createApiKey>;
let revokeKey: MockInstance<typeof endpoints.revokeApiKey>;
let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  let keys: ApiKeyDTO[] = [KEY];
  listKeys = vi.spyOn(endpoints, "apiKeys").mockImplementation(async () => keys);
  createKey = vi.spyOn(endpoints, "createApiKey").mockImplementation(async (input) => {
    const key: ApiKeyDTO = { ...KEY, id: 2, name: input.name, prefix: "psk_new", readOnly: input.readOnly ?? false };
    keys = [...keys, key];
    return { key, token: "psk_new_full_secret_token", mcpUrl: "https://ps.example.com/mcp" };
  });
  revokeKey = vi.spyOn(endpoints, "revokeApiKey").mockImplementation(async (id) => {
    keys = keys.filter((k) => k.id !== id);
  });
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ApiKeysSection />
    </QueryClientProvider>,
  );
}

describe("Profile > API keys", () => {
  it("lists the keys with prefix, dates and the Read only badge, plus the setup how-to", async () => {
    show();
    const list = await screen.findByRole("list", { name: "API keys" });
    const row = within(list).getByText("Laptop").closest("li")!;
    expect(within(row).getByText("psk_abc…")).toBeTruthy();
    expect(within(row).getByText("Read only")).toBeTruthy();
    expect(row.textContent).toMatch(/Last used Never/);
    expect(row.textContent).toMatch(/Never expires/);
    expect((screen.getByRole("textbox", { name: "MCP endpoint" }) as HTMLInputElement).value).toBe(`${window.location.origin}/mcp`);
    expect(screen.getByText(/"Authorization": "Bearer <your key>"/)).toBeTruthy();
  });

  it("creates a key and shows its token once, with Copy and the MCP endpoint", async () => {
    show();
    await screen.findByText("Laptop");
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByRole("combobox", { name: "Expires after" }) as HTMLSelectElement).value).toBe("90");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Name/ }), { target: { value: "  Claude  " } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Expires after" }), { target: { value: "never" } });
    fireEvent.click(within(dialog).getByRole("switch", { name: "Read only" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create key" }));
    await waitFor(() => expect(createKey).toHaveBeenCalledWith({ name: "Claude", expiresInDays: null, readOnly: true }));

    const shown = await screen.findByRole("dialog", { name: "Your new API key" });
    expect(within(shown).getByText(/won't be shown again/)).toBeTruthy();
    expect((within(shown).getByRole("textbox", { name: 'Key "Claude"' }) as HTMLInputElement).value).toBe("psk_new_full_secret_token");
    expect((within(shown).getByRole("textbox", { name: "MCP endpoint" }) as HTMLInputElement).value).toBe("https://ps.example.com/mcp");
    // The HTTPS endpoint gets the mcp-remote bridge, with the full key in AUTH_HEADER.
    expect(within(shown).getByText(/"mcp-remote"/)).toBeTruthy();
    expect(within(shown).getByText(/"AUTH_HEADER": "Bearer psk_new_full_secret_token"/)).toBeTruthy();
    fireEvent.click(within(shown).getByRole("button", { name: "Copy key" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("psk_new_full_secret_token"));

    // Closing throws the token away: reopening shows the empty form, and the list shows only the prefix.
    fireEvent.click(within(shown).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("psk_new_full_secret_token")).toBeNull();
    expect(await screen.findByText("psk_new…")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    const again = await screen.findByRole("dialog", { name: "Create API key" });
    expect((within(again).getByRole("textbox", { name: /Name/ }) as HTMLInputElement).value).toBe("");
  });

  it("revokes a key after a confirm", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Revoke Laptop" }));
    const confirm = await screen.findByRole("dialog", { name: "Revoke API key?" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Revoke key" }));
    await waitFor(() => expect(revokeKey).toHaveBeenCalledWith(1));
    await waitFor(() => expect(screen.getByText("No API keys yet.")).toBeTruthy());
    expect(listKeys.mock.calls.length).toBeGreaterThan(1);
  });

  it(`disables Create key with a hint at ${MAX_API_KEYS} keys`, async () => {
    listKeys.mockResolvedValue(Array.from({ length: MAX_API_KEYS }, (_, i) => ({ ...KEY, id: i + 1, name: `Key ${i + 1}` })));
    show();
    await screen.findByText("Key 20");
    expect((screen.getByRole("button", { name: "Create key" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/reached the limit of 20 active keys/)).toBeTruthy();
  });
});

describe("mcpConfigSnippet", () => {
  it("connects plain-http endpoints directly, with the key as a bearer header", () => {
    const config = JSON.parse(mcpConfigSnippet("http://localhost:8080/mcp"));
    expect(config.mcpServers.powerscape).toEqual({
      type: "http",
      url: "http://localhost:8080/mcp",
      headers: { Authorization: "Bearer <your key>" },
    });
  });

  it("bridges HTTPS (proxied) endpoints through mcp-remote, the key in AUTH_HEADER", () => {
    const config = JSON.parse(mcpConfigSnippet("https://ps.example.com/mcp", "psk_secret"));
    expect(config.mcpServers.powerscape).toEqual({
      command: "npx",
      args: ["-y", "mcp-remote", "https://ps.example.com/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      env: { AUTH_HEADER: "Bearer psk_secret" },
    });
  });

  it("keeps the key a placeholder in the bridged snippet when none is given", () => {
    const config = JSON.parse(mcpConfigSnippet("https://ps.example.com/mcp"));
    expect(config.mcpServers.powerscape.env).toEqual({ AUTH_HEADER: "Bearer <your key>" });
  });
});

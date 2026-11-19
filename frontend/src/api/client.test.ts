import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./client";
import { CLIENT_ID, CLIENT_ID_HEADER } from "./clientId";

/*
 * Every API request names this tab, so the live stream leaves the tab's own changes out of what
 * it tells this tab and tells every other tab and user.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("api", () => {
  it("sends this tab's id with reads and writes", async () => {
    const fetch = vi.fn(() => Promise.resolve(new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })));
    vi.stubGlobal("fetch", fetch);
    await api("/api/projects");
    await api("/api/tasks/1", { method: "PATCH", body: { title: "T" } });
    const calls = fetch.mock.calls as unknown as [string, RequestInit][];
    for (const [, init] of calls) {
      expect((init.headers as Record<string, string>)[CLIENT_ID_HEADER]).toBe(CLIENT_ID);
    }
    expect((calls[1]![1].headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(CLIENT_ID).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });
});

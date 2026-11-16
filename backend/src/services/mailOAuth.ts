import type { SmtpOAuthSettings } from "../config.js";

/**
 * OAuth 2.0 access tokens for the SMTP sign-in (Phase 6.23). The token is fetched from the
 * provider's token URL on the first send, cached in memory and renewed a minute before it
 * expires — or at once when the server rejects one (`accessToken(true)`). A refresh token the
 * provider rotates is kept for the rest of the process's life. Nothing here is logged: tokens,
 * the client secret and the refresh token never reach a log or the browser.
 */

/** Renew this long before the token actually expires, so a send never races the expiry. */
const RENEW_MARGIN_MS = 60_000;

/** The slice of `fetch` the token request needs; tests pass a stub. */
export interface TokenHttpResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}
export type TokenFetch = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string },
) => Promise<TokenHttpResponse>;

/** A provider's answer to a grant request: the fields this app uses, everything else ignored. */
interface TokenResponseBody {
  access_token?: unknown;
  expires_in?: unknown;
  refresh_token?: unknown;
  error?: unknown;
  error_description?: unknown;
}

export class MailOAuthTokens {
  private readonly settings: SmtpOAuthSettings;
  private readonly fetchImpl: TokenFetch;
  private readonly now: () => number;
  private refreshToken: string | null;
  private cached: { token: string; expiresAt: number } | null = null;
  /** One grant request at a time: concurrent sends share it instead of racing the provider. */
  private inFlight: Promise<string> | null = null;

  constructor(settings: SmtpOAuthSettings, deps: { fetch?: TokenFetch; now?: () => number } = {}) {
    this.settings = settings;
    this.fetchImpl = deps.fetch ?? fetch;
    this.now = deps.now ?? Date.now;
    this.refreshToken = settings.refreshToken;
  }

  /**
   * A usable access token: the cached one while it is fresh, else a new grant. `force` discards
   * the cache — the SMTP server rejected the token, so it is renewed at once.
   */
  async accessToken(force = false): Promise<string> {
    if (!force && this.cached && this.now() < this.cached.expiresAt - RENEW_MARGIN_MS) return this.cached.token;
    if (this.inFlight) return this.inFlight;
    this.cached = null;
    this.inFlight = this.requestToken().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  /**
   * The grant, picked by whether a refresh token is set: `refresh_token` (Gmail, delegated
   * Microsoft 365) or `client_credentials` (app-only Microsoft 365). A failure is reported as
   * "Could not get a mail sign-in token: …" with the provider's error code — never the request,
   * which carries the secrets.
   */
  private async requestToken(): Promise<string> {
    const params = new URLSearchParams({
      client_id: this.settings.clientId,
      client_secret: this.settings.clientSecret,
      scope: this.settings.scope,
    });
    if (this.refreshToken) {
      params.set("grant_type", "refresh_token");
      params.set("refresh_token", this.refreshToken);
    } else {
      params.set("grant_type", "client_credentials");
    }

    let res: TokenHttpResponse;
    try {
      res = await this.fetchImpl(this.settings.tokenUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: params.toString(),
      });
    } catch (err) {
      // A network failure's message names the host, not the request body; safe to pass on.
      throw new Error(`Could not get a mail sign-in token: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }

    const body = (await res.json().catch(() => null)) as TokenResponseBody | null;
    if (!res.ok || typeof body?.access_token !== "string" || !body.access_token) {
      const code = typeof body?.error === "string" ? body.error : `HTTP ${res.status}`;
      const detail = typeof body?.error_description === "string" ? `: ${oneLine(body.error_description)}` : "";
      throw new Error(`Could not get a mail sign-in token: ${code}${detail}`);
    }
    const expiresIn = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : 3600;
    // Google rotates refresh tokens: the newest one is the only one that keeps working.
    if (typeof body.refresh_token === "string" && body.refresh_token) this.refreshToken = body.refresh_token;
    this.cached = { token: body.access_token, expiresAt: this.now() + expiresIn * 1000 };
    return body.access_token;
  }
}

/** A provider's explanation on one line, short enough for the admin's screen. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 200);
}

/** Whether an SMTP failure is the server rejecting the sign-in (so a fresh token may fix it). */
export function isAuthRejection(err: unknown): boolean {
  const e = err as { code?: string; responseCode?: number } | null;
  return e?.code === "EAUTH" || e?.responseCode === 535;
}
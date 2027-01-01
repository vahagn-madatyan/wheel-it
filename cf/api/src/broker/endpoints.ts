export const LIVE_HOSTS = new Set([
  "api.alpaca.markets",
  "broker-api.alpaca.markets",
]);

export class LiveEndpointRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LiveEndpointRefused";
  }
}

export function hostOf(url: string | null | undefined): string {
  if (!url) {
    return "";
  }
  try {
    const parsed = new URL(url.includes("://") ? url : `https://${url}`);
    return parsed.hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function assertNotLiveUrl(url: string | null | undefined): void {
  const host = hostOf(url);
  if (LIVE_HOSTS.has(host)) {
    throw new LiveEndpointRefused(
      `live Alpaca endpoint refused: ${host}. Use paper trading or the local fake.`,
    );
  }
}

export function assertNotLiveTradingUrl(url: string | null | undefined): void {
  assertNotLiveUrl(url);
}

const OAUTH_TOKEN_HOSTS = new Set([
  "api.alpaca.markets",
  "oauth.local.test",
  "127.0.0.1",
  "localhost",
]);

/** OAuth token exchange is the only allowed call to api.alpaca.markets. */
export function assertOauthTokenUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.pathname !== "/oauth/token") {
    throw new LiveEndpointRefused("OAuth token URL must be /oauth/token");
  }
  if (!OAUTH_TOKEN_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new LiveEndpointRefused(
      `OAuth token host refused: ${parsed.hostname}`,
    );
  }
}

export function tradingBaseUrl(paper: boolean, override?: string | null): string {
  if (override) {
    assertNotLiveUrl(override);
    return override.replace(/\/$/, "");
  }
  if (!paper) {
    throw new LiveEndpointRefused(
      "live Alpaca trading is refused without an explicit paper override",
    );
  }
  return "https://paper-api.alpaca.markets";
}

import { assertOauthTokenUrl } from "../broker/endpoints";
import { bytesToB64 } from "../crypto/envelope";

export const OAUTH_CALLBACK_PATH = "/api/alpaca/oauth/callback";

export class OauthRedirectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OauthRedirectError";
  }
}

/** Use only the configured redirect URI. Any other value is rejected. */
export function configuredRedirectUri(
  configured: string | undefined,
  requested?: string | null,
): string {
  if (!configured) {
    throw new OauthRedirectError("oauth redirect URI is not configured");
  }
  let parsed: URL;
  try {
    parsed = new URL(configured);
  } catch {
    throw new OauthRedirectError("oauth redirect URI is invalid");
  }
  if (parsed.pathname !== OAUTH_CALLBACK_PATH) {
    throw new OauthRedirectError("oauth redirect URI path is invalid");
  }
  if (requested && requested !== configured) {
    throw new OauthRedirectError("redirect_uri is not allowed");
  }
  return configured;
}

export function randomUrlSafe(bytes = 32): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return bytesToB64(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return bytesToB64(new Uint8Array(digest))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function buildAuthorizeUrl(input: {
  authorizeUrl: string;
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
}): string {
  const url = new URL(input.authorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("state", input.state);
  url.searchParams.set("scope", "account:write trading data");
  url.searchParams.set("env", "paper");
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export async function exchangeAuthorizationCode(input: {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
  verifier: string;
}): Promise<{ accessToken: string; scope: string }> {
  assertOauthTokenUrl(input.tokenUrl);
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
    code_verifier: input.verifier,
  });
  const response = await fetch(input.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) {
    throw new Error("oauth token exchange failed");
  }
  const json = (await response.json()) as {
    access_token?: string;
    scope?: string;
  };
  if (!json.access_token) {
    throw new Error("oauth token missing");
  }
  return { accessToken: json.access_token, scope: json.scope ?? "" };
}

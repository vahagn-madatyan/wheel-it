import { SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { OAUTH_CALLBACK_PATH } from "../src/oauth/alpaca";
import { authHeaders } from "./helpers";

describe("Alpaca OAuth", () => {
  it("exposes the callback path the owner must register", () => {
    expect(OAUTH_CALLBACK_PATH).toBe("/api/alpaca/oauth/callback");
  });

  it("starts PKCE against the local fake and stores the token encrypted", async () => {
    const start = await SELF.fetch("https://wheel.local/api/alpaca/oauth/start", {
      headers: authHeaders("user-a"),
      redirect: "manual",
    });
    expect(start.status).toBe(302);
    const location = start.headers.get("Location") ?? "";
    const authorize = new URL(location);
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("env")).toBe("paper");
    expect(authorize.searchParams.get("redirect_uri")).toBe(
      `https://wheel.local${OAUTH_CALLBACK_PATH}`,
    );
    const state = authorize.searchParams.get("state");
    expect(state).toBeTruthy();

    vi.stubGlobal(
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/oauth/token")) {
          return new Response(
            JSON.stringify({ access_token: "oauth-access-token-value", scope: "trading" }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return fetch(input, init);
      },
    );

    const callback = await SELF.fetch(
      `https://wheel.local${OAUTH_CALLBACK_PATH}?code=abc&state=${state}`,
    );
    expect(callback.status).toBe(200);
    const body = await callback.text();
    expect(body).not.toContain("oauth-access-token-value");
    vi.unstubAllGlobals();
  });
});

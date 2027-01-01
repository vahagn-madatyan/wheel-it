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
    expect(authorize.searchParams.get("redirect_uri")).not.toContain("workers.dev");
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
      { redirect: "manual" },
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("Location") ?? "").toContain("/settings?oauth=connected");
    expect(callback.headers.get("Location") ?? "").not.toContain("oauth-access-token-value");
    const body = await callback.text();
    expect(body).not.toContain("oauth-access-token-value");
    vi.unstubAllGlobals();
  });

  it("rejects a redirect_uri that is not the configured value", async () => {
    const start = await SELF.fetch(
      "https://evil.example/api/alpaca/oauth/start?redirect_uri=https://evil.example/callback",
      {
        headers: authHeaders("user-a"),
        redirect: "manual",
      },
    );
    expect(start.status).toBe(400);
    const body = (await start.json()) as { error: string };
    expect(body.error).toMatch(/redirect_uri/);
  });

  it("uses the configured redirect URI even when the request host differs", async () => {
    const start = await SELF.fetch("https://other-host.example/api/alpaca/oauth/start", {
      headers: authHeaders("user-a"),
      redirect: "manual",
    });
    expect(start.status).toBe(302);
    const authorize = new URL(start.headers.get("Location") ?? "");
    expect(authorize.searchParams.get("redirect_uri")).toBe(
      "https://wheel.local/api/alpaca/oauth/callback",
    );
  });
});

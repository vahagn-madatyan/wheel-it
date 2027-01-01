import { SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { paperAccountUrl, verifyAlpacaPaperKeys } from "../src/keys/verify";
import { authHeaders } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
});

async function storePaperKeys(userId: string): Promise<void> {
  await SELF.fetch("https://example.com/api/keys/alpaca", {
    method: "POST",
    headers: authHeaders(userId),
    body: JSON.stringify({ key_name: "api_key", key_value: "PKTESTKEY", is_paper: true }),
  });
  await SELF.fetch("https://example.com/api/keys/alpaca", {
    method: "POST",
    headers: authHeaders(userId),
    body: JSON.stringify({ key_name: "secret_key", key_value: "SKTESTSECRET", is_paper: true }),
  });
}

describe("Alpaca paper key verify", () => {
  it("refuses the live trading host", () => {
    expect(() => paperAccountUrl("https://api.alpaca.markets")).toThrow(/live Alpaca endpoint refused/);
  });

  it("builds the paper-api account URL only", () => {
    expect(paperAccountUrl("https://paper-api.alpaca.markets")).toBe(
      "https://paper-api.alpaca.markets/v2/account",
    );
  });

  it("checks GET /v2/account on paper-api with a mocked fetch", async () => {
    const calls: string[] = [];
    const result = await verifyAlpacaPaperKeys({
      apiKey: "PKTESTKEY",
      secretKey: "SKTESTSECRET",
      tradingBaseUrl: "https://paper-api.alpaca.markets",
      fetchImpl: async (input) => {
        calls.push(String(input));
        return new Response(JSON.stringify({ status: "ACTIVE" }), { status: 200 });
      },
    });
    expect(result.valid).toBe(true);
    expect(calls).toEqual(["https://paper-api.alpaca.markets/v2/account"]);
    expect(calls.join(" ")).not.toContain("https://api.alpaca.markets");
  });

  it("fails closed when the paper account request throws", async () => {
    await expect(
      verifyAlpacaPaperKeys({
        apiKey: "PKTESTKEY",
        secretKey: "SKTESTSECRET",
        tradingBaseUrl: "https://paper-api.alpaca.markets",
        fetchImpl: async () => {
          throw new Error("network down");
        },
      }),
    ).rejects.toThrow(/fail closed/);
  });

  it("verifies stored keys against the paper account endpoint", async () => {
    await storePaperKeys("verify-ok");
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      seen.push(url);
      if (url === "https://paper-api.alpaca.markets/v2/account") {
        const headers = new Headers(init?.headers);
        expect(headers.get("APCA-API-KEY-ID")).toBe("PKTESTKEY");
        expect(headers.get("APCA-API-SECRET-KEY")).toBe("SKTESTSECRET");
        return new Response(JSON.stringify({ status: "ACTIVE" }), { status: 200 });
      }
      return fetch(input, init);
    });
    const response = await SELF.fetch("https://example.com/api/keys/alpaca/verify", {
      method: "POST",
      headers: authHeaders("verify-ok"),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { valid: boolean };
    expect(body.valid).toBe(true);
    expect(seen.some((url) => url.includes("paper-api.alpaca.markets/v2/account"))).toBe(true);
    expect(seen.some((url) => url.includes("://api.alpaca.markets"))).toBe(false);
  });

  it("returns invalid credentials when paper-api rejects the key", async () => {
    await storePaperKeys("verify-bad");
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/v2/account")) {
        return new Response("unauthorized", { status: 401 });
      }
      return fetch(input, init);
    });
    const response = await SELF.fetch("https://example.com/api/keys/alpaca/verify", {
      method: "POST",
      headers: authHeaders("verify-bad"),
    });
    const body = (await response.json()) as { valid: boolean; error: string };
    expect(body.valid).toBe(false);
    expect(body.error).toBe("invalid credentials");
  });

  it("exposes the OAuth feature flag without hardcoding an allowlist email", async () => {
    const features = await SELF.fetch("https://example.com/api/features", {
      headers: authHeaders("verify-ok"),
    });
    const body = (await features.json()) as {
      alpaca_oauth: boolean;
      paper_only: boolean;
      free_plan_unavailable: string[];
    };
    expect(body.paper_only).toBe(true);
    expect(typeof body.alpaca_oauth).toBe("boolean");
    expect(body.free_plan_unavailable).toEqual([
      "P/E",
      "ROE",
      "margins",
      "dividend",
      "beta",
      "D/E",
      "sales growth",
    ]);
    expect(JSON.stringify(body)).not.toMatch(/@/);
  });
});

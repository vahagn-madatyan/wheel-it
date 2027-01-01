import { SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";

function b64url(data: ArrayBuffer | Uint8Array | string): string {
  const bytes =
    typeof data === "string"
      ? new TextEncoder().encode(data)
      : data instanceof Uint8Array
        ? data
        : new Uint8Array(data);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function signJwt(
  privateKey: CryptoKey,
  payload: Record<string, unknown>,
  kid: string,
): Promise<string> {
  const header = b64url(JSON.stringify({ alg: "RS256", kid, typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(`${header}.${body}`),
  );
  return `${header}.${body}.${b64url(signature)}`;
}

describe("Access JWT verification", () => {
  it("accepts a signed token with matching kid, issuer, audience, and expiry", async () => {
    const pair = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      if (String(input).includes("/cdn-cgi/access/certs")) {
        return new Response(JSON.stringify({ keys: [{ ...jwk, kid: "kid-1" }] }), {
          status: 200,
        });
      }
      return fetch(input);
    });
    const token = await signJwt(
      pair.privateKey,
      {
        sub: "jwt-user",
        aud: "wheel-it-test",
        iss: "https://team.cloudflareaccess.com",
        exp: Math.floor(Date.now() / 1000) + 600,
        email: "jwt@example.com",
      },
      "kid-1",
    );
    const response = await SELF.fetch("https://example.com/api/keys/status", {
      headers: { "Cf-Access-Jwt-Assertion": token },
    });
    expect(response.status).toBe(200);
    vi.unstubAllGlobals();
  });

  it("rejects a token whose kid does not match any JWKS key", async () => {
    const pair = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      if (String(input).includes("/cdn-cgi/access/certs")) {
        return new Response(JSON.stringify({ keys: [{ ...jwk, kid: "other-kid" }] }), {
          status: 200,
        });
      }
      return fetch(input);
    });
    const token = await signJwt(
      pair.privateKey,
      {
        sub: "jwt-user",
        aud: "wheel-it-test",
        iss: "https://team.cloudflareaccess.com",
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      "kid-1",
    );
    const response = await SELF.fetch("https://example.com/api/keys/status", {
      headers: { "Cf-Access-Jwt-Assertion": token },
    });
    expect(response.status).toBe(401);
    vi.unstubAllGlobals();
  });

  it("rejects an expired token", async () => {
    const pair = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      if (String(input).includes("/cdn-cgi/access/certs")) {
        return new Response(JSON.stringify({ keys: [{ ...jwk, kid: "kid-1" }] }), {
          status: 200,
        });
      }
      return fetch(input);
    });
    const token = await signJwt(
      pair.privateKey,
      {
        sub: "jwt-user",
        aud: "wheel-it-test",
        iss: "https://team.cloudflareaccess.com",
        exp: Math.floor(Date.now() / 1000) - 30,
      },
      "kid-1",
    );
    const response = await SELF.fetch("https://example.com/api/keys/status", {
      headers: { "Cf-Access-Jwt-Assertion": token },
    });
    expect(response.status).toBe(401);
    vi.unstubAllGlobals();
  });

  it("rejects a token with the wrong audience", async () => {
    const pair = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      if (String(input).includes("/cdn-cgi/access/certs")) {
        return new Response(JSON.stringify({ keys: [{ ...jwk, kid: "kid-1" }] }), {
          status: 200,
        });
      }
      return fetch(input);
    });
    const token = await signJwt(
      pair.privateKey,
      {
        sub: "jwt-user",
        aud: "other-app",
        iss: "https://team.cloudflareaccess.com",
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      "kid-1",
    );
    const response = await SELF.fetch("https://example.com/api/keys/status", {
      headers: { "Cf-Access-Jwt-Assertion": token },
    });
    expect(response.status).toBe(401);
    vi.unstubAllGlobals();
  });

  it("rejects a token with the wrong issuer", async () => {
    const pair = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const token = await signJwt(
      pair.privateKey,
      {
        sub: "jwt-user",
        aud: "wheel-it-test",
        iss: "https://evil.example",
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      "kid-1",
    );
    const response = await SELF.fetch("https://example.com/api/keys/status", {
      headers: { "Cf-Access-Jwt-Assertion": token },
    });
    expect(response.status).toBe(401);
  });
});

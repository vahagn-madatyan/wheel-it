import { describe, expect, it } from "vitest";
import { decodeKek, decryptSecret, encryptSecret } from "../src/crypto/envelope";
import { redactText } from "../src/crypto/redact";

const KEK = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

describe("envelope encryption", () => {
  it("round trips", async () => {
    const blob = await encryptSecret("sk-test-alpaca-api-key-12345", KEK);
    expect(await decryptSecret(blob, KEK)).toBe("sk-test-alpaca-api-key-12345");
  });

  it("returns four byte fields", async () => {
    const blob = await encryptSecret("test", KEK);
    expect(blob.encryptedValue).toBeInstanceOf(Uint8Array);
    expect(blob.encryptedDek).toBeInstanceOf(Uint8Array);
    expect(blob.nonce.byteLength).toBe(12);
    expect(blob.dekNonce.byteLength).toBe(12);
  });

  it("rejects the wrong kek", async () => {
    const blob = await encryptSecret("secret", KEK);
    const other = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
    await expect(decryptSecret(blob, other)).rejects.toThrow();
  });

  it("uses unique nonces", async () => {
    const a = await encryptSecret("same", KEK);
    const b = await encryptSecret("same", KEK);
    expect(a.nonce).not.toEqual(b.nonce);
    expect(a.encryptedValue).not.toEqual(b.encryptedValue);
  });

  it("round trips empty, long, and unicode values", async () => {
    for (const value of ["", "x".repeat(1000), "🔐 ключ"]) {
      const blob = await encryptSecret(value, KEK);
      expect(await decryptSecret(blob, KEK)).toBe(value);
    }
  });

  it("rejects missing, invalid, and short keks", () => {
    expect(() => decodeKek(undefined)).toThrow(/not set/);
    expect(() => decodeKek("%%%")).toThrow(/base64/);
    expect(() => decodeKek(btoa("short-key-16bytes"))).toThrow(/32 bytes/);
  });
});

describe("redaction", () => {
  it("strips api keys and tokens", () => {
    const text = redactText("api_key=SUPERSECRET token=abcd");
    expect(text).not.toContain("SUPERSECRET");
    expect(text).toContain("REDACTED");
  });
});

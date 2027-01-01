import { describe, expect, it } from "vitest";
import { authenticateRequest } from "../../src/auth/access";

describe("dev auth gate", () => {
  it("ignores WHEEL_DEV_AUTH outside local and test", async () => {
    const request = new Request("https://example.com/api/me", {
      headers: { "X-Wheel-Dev-User": "alice" },
    });
    await expect(
      authenticateRequest(request, {
        ENVIRONMENT: "production",
        WHEEL_DEV_AUTH: "1",
      } as Env),
    ).rejects.toThrow(/missing Access JWT/);
  });
});

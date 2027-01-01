import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(here, "migrations"));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            ENVIRONMENT: "test",
            WHEEL_DEV_AUTH: "1",
            PAPER_ONLY: "true",
            WHEEL_TOKEN_KEK: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            ALPACA_OAUTH_CLIENT_ID: "local-client-id",
            ALPACA_OAUTH_CLIENT_SECRET: "local-client-secret",
            ALPACA_OAUTH_AUTHORIZE_URL: "https://oauth.local.test/oauth/authorize",
            ALPACA_OAUTH_TOKEN_URL: "https://oauth.local.test/oauth/token",
            ALPACA_OAUTH_REDIRECT_URI:
              "https://wheel.local/api/alpaca/oauth/callback",
            ALPACA_TRADING_BASE_URL: "https://paper-api.alpaca.markets",
            AUTO_APPROVE_WITHIN_LIMITS: "0",
            LIMIT_PRICE_BOUND_BPS: "100",
            WHEEL_ALPACA_OAUTH_ENABLED: "1",
            WHEEL_ACCESS_AUD: "wheel-it-test",
            WHEEL_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/apply-migrations.ts"],
      include: ["test/**/*.test.ts"],
      exclude: ["test/node/**"],
    },
  };
});

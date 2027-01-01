import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("production wiring and broker bypass", () => {
  it("does not install verification fakes in the production worker", () => {
    const source = readFileSync(join(ROOT, "src/index.ts"), "utf8");
    expect(source).not.toContain("installMarketCalendar");
    expect(source).not.toContain("AlwaysOpenMarketCalendar");
    expect(source).not.toContain("FakeEarningsProvider");
    expect(source).not.toContain("verify_api");
  });

  it("keeps wrangler production vars paper-only and without fakes", () => {
    const source = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8");
    expect(source).toContain('"PAPER_ONLY": "true"');
    expect(source).toContain('"WHEEL_DEV_AUTH": "0"');
    expect(source).toContain('"WHEEL_ALPACA_OAUTH_ENABLED": "0"');
    expect(source).not.toContain("AlwaysOpenMarketCalendar");
    expect(source).toContain("paper-api.alpaca.markets");
    expect(source).not.toContain("https://api.alpaca.markets/v2");
    expect(source).toContain('"name": "wheel-it-api"');
    expect(source).toContain(
      "https://wheel-it-api.vmadatyan96.workers.dev/api/alpaca/oauth/callback",
    );
    const market = readFileSync(join(ROOT, "src/calendar/market.ts"), "utf8");
    expect(market).toContain("new MissingCalendar()");
    expect(market).not.toContain("productionCalendar: MarketCalendar = new WeekdayMarketCalendar()");
  });

  it("requires D1 migration fields for the ledger contract", () => {
    const sql = readFileSync(join(ROOT, "migrations/0001_init.sql"), "utf8");
    expect(sql).toContain("intent_payload");
    expect(sql).toContain("client_order_id");
    expect(sql).toContain("submitting");
    expect(sql).not.toContain("auth.users");
    expect(sql).not.toContain("jsonb");
    expect(sql).not.toContain("ROW LEVEL SECURITY");
  });

  it("limits broker order calls to adapters and the gateway", () => {
    const gateway = readFileSync(join(ROOT, "src/gateway/orderGateway.ts"), "utf8");
    expect(gateway).toContain("submitOrder");
    const index = readFileSync(join(ROOT, "src/index.ts"), "utf8");
    const durable = readFileSync(join(ROOT, "src/durable/TradingAccount.ts"), "utf8");
    expect(index).not.toContain("submitOrder(");
    expect(durable).toContain("submitApproved");
    expect(durable).toContain("submitApprovedOrder");
    expect(durable).toContain("oauth_token");
    expect(durable).toContain("api_key");
    expect(durable).toContain("secret_key");
    expect(durable).not.toContain('apiKey: "unused"');
  });

  it("never constructs the fake broker adapter in production restore", () => {
    const durable = readFileSync(join(ROOT, "src/durable/TradingAccount.ts"), "utf8");
    expect(durable).toContain("FailClosedBrokerAdapter");
    expect(durable).toContain('this.env.ENVIRONMENT === "test" || this.env.ENVIRONMENT === "local"');
    const restore = durable.slice(durable.indexOf("private restore"), durable.indexOf("private riskConfig"));
    expect(restore).not.toContain("new FakeBrokerAdapter");
  });

  it("refreshes the calendar without decrypting a user token", () => {
    const index = readFileSync(join(ROOT, "src/index.ts"), "utf8");
    const refresh = index.slice(index.indexOf("async function refreshCalendar"), index.indexOf("async function resolveAccountId"));
    expect(refresh).not.toContain("oauth_token");
    expect(refresh).not.toContain("decryptSecret");
    expect(refresh).toContain("ALPACA_CALENDAR_KEY_ID");
  });

  it("reads PAPER_ONLY into the risk config and refuses a live boot", () => {
    const durable = readFileSync(join(ROOT, "src/durable/TradingAccount.ts"), "utf8");
    const index = readFileSync(join(ROOT, "src/index.ts"), "utf8");
    expect(durable).toContain("paperOnly: this.env.PAPER_ONLY");
    const paperOnly = readFileSync(join(ROOT, "src/paperOnly.ts"), "utf8");
    expect(paperOnly).toContain("PAPER_ONLY");
    expect(paperOnly).toContain("LIVE_TRADING_OPT_IN");
    expect(index).toContain("assertPaperOnlyBoot");
    const scheduled = index.slice(index.indexOf("async scheduled"));
    expect(scheduled).toContain("assertPaperOnlyBoot");
  });

  it("writes ledger status only through markStatus", () => {
    const srcRoot = join(ROOT, "src");
    const files = [
      "gateway/orderGateway.ts",
      "durable/TradingAccount.ts",
      "index.ts",
      "sources.ts",
      "ledger/memory.ts",
    ];
    for (const file of files) {
      const source = readFileSync(join(srcRoot, file), "utf8");
      const writes = source.match(/(?:reserved\.)?entry\.status\s*=(?!=)/g) ?? [];
      if (file === "ledger/memory.ts") {
        expect(writes).toEqual(["entry.status ="]);
        expect(source).toContain("this.markStatus(userId, clientOrderId, \"submitted\")");
      } else {
        expect(writes, file).toEqual([]);
      }
    }
  });

  it("keeps production screening on free Massive, Alpaca indicative, and Finnhub sources", () => {
    const index = readFileSync(join(ROOT, "src/index.ts"), "utf8");
    const massive = readFileSync(join(ROOT, "src/screener/massive.ts"), "utf8");
    const options = readFileSync(join(ROOT, "src/screener/alpaca-options.ts"), "utf8");
    expect(index).toContain("MASSIVE_API_KEY");
    expect(index).toContain("FakeScreenMarket");
    expect(index).toContain('env.ENVIRONMENT === "test" || env.ENVIRONMENT === "local"');
    expect(massive).toContain("https://api.massive.com");
    expect(massive).toContain("/v3/reference/tickers/");
    expect(massive).toContain("/v2/aggs/ticker/");
    expect(massive).not.toContain("/v3/snapshot/options");
    expect(options).toContain("feed=indicative");
    expect(options).not.toContain("/v3/snapshot/options");
    const callback = index.slice(
      index.indexOf("async function handleOauthCallback"),
      index.indexOf("async function handleMe"),
    );
    expect(callback).toContain("WHEEL_ALPACA_OAUTH_ENABLED");
  });

  it("does not hardcode account balances", () => {
    const index = readFileSync(join(ROOT, "src/index.ts"), "utf8");
    const account = index.slice(index.indexOf("async function handleAccount"));
    expect(account).not.toContain("buying_power: 10000");
    expect(account).toContain("accountSnapshot");
  });
});

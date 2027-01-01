import { describe, expect, it } from "vitest";
import { assertNotLiveUrl, LiveEndpointRefused } from "../src/broker/endpoints";
import { intentIdempotencyKeyFromPayload } from "../src/gateway/idempotency";
import {
  LLMClient,
  assertMarketDataShareAllowed,
  researchOnlyMcpGuard,
} from "../src/llm";
import { parseContract, updateWheelState } from "../src/wheel/state";
import { makeGateway, NOW, validContext, validPutIntent } from "./helpers";

describe("regressions and flags", () => {
  it("parses qty -1.0 as a short put", () => {
    const state = updateWheelState([
      { symbol: "WHEEL270130P00045000", qty: "-1.0", assetClass: "us_option" },
    ]);
    expect(state.WHEEL?.type).toBe("short_put");
  });

  it("parses OCC symbols", () => {
    const parsed = parseContract("WHEEL270130P00045000");
    expect(parsed).toEqual({
      underlying: "WHEEL",
      right: "P",
      strike: 45,
      expiry: "270130",
    });
  });

  it("derives a stable idempotency key that ignores quote time", async () => {
    const payload = {
      user_id: "user-a",
      account_id: "acct-a",
      symbol: "WHEEL270130P00045000",
      underlying: "WHEEL",
      side: "sell",
      qty: 1,
      intent_type: "sell_put",
      strike: 45,
      expiry: "270130",
      quote_timestamp: "2026-06-15T14:00:00+00:00",
    };
    const key = await intentIdempotencyKeyFromPayload(payload);
    payload.quote_timestamp = "2026-06-15T15:00:00+00:00";
    expect(await intentIdempotencyKeyFromPayload(payload)).toBe(key);
  });

  it("dedupes request_order on the server idempotency key", async () => {
    const { gateway, adapter } = makeGateway();
    const key = await intentIdempotencyKeyFromPayload({
      user_id: "user-a",
      account_id: "acct-a",
      symbol: "WHEEL270130P00045000",
      underlying: "WHEEL",
      side: "sell",
      qty: 1,
      intent_type: "sell_put",
      strike: 45,
      expiry: "270130",
    });
    const intent = validPutIntent({
      idempotencyKey: key,
      symbol: "WHEEL270130P00045000",
      strike: 45,
    });
    const first = await gateway.requestOrder(intent, validContext(), NOW);
    const second = await gateway.requestOrder(intent, validContext(), NOW);
    expect(first.status).toBe("pending_approval");
    expect(second.idempotentReplay).toBe(true);
    expect(adapter.submitCalls).toBe(0);
  });

  it("refuses live Alpaca hosts", () => {
    expect(() => assertNotLiveUrl("https://api.alpaca.markets")).toThrow(LiveEndpointRefused);
  });

  it("keeps LLM, market-data sharing, and MCP order placement off", () => {
    expect(() => new LLMClient().complete("hello", "u1")).toThrow(/disabled/);
    const client = new LLMClient(
      { enabled: true, perUserSpendingCapUsd: 1 },
      () => 0.75,
    );
    client.complete("one", "u1");
    expect(() => client.complete("two", "u1")).toThrow(/spending cap/);
    client.complete("one", "u2");
    expect(() => assertMarketDataShareAllowed("0")).toThrow(/not licensed/);
    researchOnlyMcpGuard("get_quote");
    expect(() => researchOnlyMcpGuard("submit_order")).toThrow(/never place orders/);
  });
});

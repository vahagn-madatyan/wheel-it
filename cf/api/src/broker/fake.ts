import { assertBuyToClose, assertOpeningSide } from "./sides";
import type {
  BrokerAccount,
  BrokerAdapter,
  BrokerOrder,
  BrokerPosition,
  Quote,
  SubmitOrderRequest,
} from "./types";

export class FakeBrokerAdapter implements BrokerAdapter {
  submitted: SubmitOrderRequest[] = [];
  closed: Array<{ symbol: string; clientOrderId: string; limitPrice: number }> =
    [];
  submitCalls = 0;
  closeCalls = 0;
  private readonly orders = new Map<string, BrokerOrder>();
  private positions: BrokerPosition[] = [];
  quotes = new Map<string, Quote>();
  account: BrokerAccount = {
    equity: 10_000,
    lastEquity: 10_000,
    cash: 10_000,
    buyingPower: 10_000,
  };
  missingQuote = false;
  staleQuote = false;
  missingAccount = false;
  failOpenOrders = false;
  failStatusLookup = false;
  openOrdersDelayMs = 0;

  constructor(readonly paper = true) {}

  setPositions(positions: BrokerPosition[]): void {
    this.positions = [...positions];
  }

  async submitOrder(request: SubmitOrderRequest): Promise<BrokerOrder> {
    assertOpeningSide(request.side);
    const existing = this.orders.get(request.clientOrderId);
    if (existing) {
      return existing;
    }
    this.submitCalls += 1;
    this.submitted.push(request);
    const order: BrokerOrder = {
      clientOrderId: request.clientOrderId,
      brokerOrderId: `fake-${this.submitCalls}`,
      symbol: request.symbol,
      qty: request.qty,
      filledQty: 0,
      side: request.side,
      status: "accepted",
      submittedAt: new Date(),
      orderType: request.orderType,
      limitPrice: request.limitPrice ?? null,
    };
    this.orders.set(request.clientOrderId, order);
    return order;
  }

  async closePosition(
    symbol: string,
    clientOrderId: string,
    limitPrice: number,
    qty = 1,
    side = "buy",
  ): Promise<BrokerOrder> {
    await assertBuyToClose(this, symbol, side);
    const existing = this.orders.get(clientOrderId);
    if (existing) {
      return existing;
    }
    this.closeCalls += 1;
    this.closed.push({ symbol, clientOrderId, limitPrice });
    const order: BrokerOrder = {
      clientOrderId,
      brokerOrderId: `fake-close-${this.closeCalls}`,
      symbol,
      qty,
      filledQty: 0,
      side,
      status: "accepted",
      submittedAt: new Date(),
      orderType: "limit",
      limitPrice,
    };
    this.orders.set(clientOrderId, order);
    return order;
  }

  async getPositions(): Promise<BrokerPosition[]> {
    return [...this.positions];
  }

  async getOrderByClientId(clientOrderId: string): Promise<BrokerOrder | null> {
    if (this.failStatusLookup) {
      throw new Error("order status failed: 503");
    }
    return this.orders.get(clientOrderId) ?? null;
  }

  async getOrderByBrokerId(brokerOrderId: string): Promise<BrokerOrder | null> {
    if (this.failStatusLookup) {
      throw new Error("order status failed: 503");
    }
    return [...this.orders.values()].find((order) => order.brokerOrderId === brokerOrderId) ?? null;
  }

  fillOpenOrders(filledAt: Date | null | undefined = undefined): void {
    for (const order of this.orders.values()) {
      if (["filled", "canceled", "cancelled", "expired", "rejected"].includes(order.status)) {
        continue;
      }
      order.status = "filled";
      order.filledQty = order.qty;
      order.filledAt = filledAt === undefined ? new Date() : filledAt;
      const existing = this.positions.find((pos) => pos.symbol === order.symbol);
      const signed = order.side === "sell" ? -Math.abs(order.qty) : Math.abs(order.qty);
      if (existing) {
        existing.qty = Number(existing.qty) + signed;
      } else {
        this.positions.push({
          symbol: order.symbol,
          qty: signed,
          assetClass: "us_option",
          avgEntryPrice: 1.25,
        });
      }
    }
    this.positions = this.positions.filter((pos) => Number(pos.qty) !== 0);
  }

  closeHeldOption(symbol: string): void {
    this.positions = this.positions.filter((pos) => pos.symbol !== symbol);
  }

  async getQuote(symbol: string): Promise<Quote> {
    if (this.missingQuote) {
      return { symbol, bid: null, ask: null, timestamp: null, delta: null };
    }
    const stored = this.quotes.get(symbol);
    if (stored) {
      return stored;
    }
    return {
      symbol,
      bid: 1.24,
      ask: 1.26,
      timestamp: this.staleQuote
        ? new Date(Date.now() - 2 * 3600_000)
        : new Date(),
      delta: -0.2,
    };
  }

  async listContracts(underlying: string, right: "P" | "C"): Promise<string[]> {
    const root = underlying.toUpperCase();
    return [`${root}260717${right}00050000`, `${root}260717${right}00055000`];
  }

  async getOpenOrders(): Promise<BrokerOrder[]> {
    if (this.openOrdersDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.openOrdersDelayMs));
    }
    if (this.failOpenOrders) {
      throw new Error("open orders failed: 503");
    }
    return [...this.orders.values()].filter(
      (order) =>
        !["filled", "canceled", "cancelled", "expired", "rejected"].includes(
          order.status.toLowerCase(),
        ),
    );
  }

  async getAccount(): Promise<BrokerAccount> {
    if (this.missingAccount) {
      return { equity: null, lastEquity: null, cash: null, buyingPower: null };
    }
    return { ...this.account };
  }
}

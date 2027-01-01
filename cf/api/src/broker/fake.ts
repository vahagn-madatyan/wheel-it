import type {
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

  constructor(readonly paper = true) {}

  setPositions(positions: BrokerPosition[]): void {
    this.positions = [...positions];
  }

  async submitOrder(request: SubmitOrderRequest): Promise<BrokerOrder> {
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
  ): Promise<BrokerOrder> {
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
      qty: 0,
      side: "close",
      status: "accepted",
      submittedAt: new Date(),
      orderType: "limit",
      limitPrice,
    };
    this.orders.set(clientOrderId, order);
    this.positions = this.positions.filter((pos) => pos.symbol !== symbol);
    return order;
  }

  async getPositions(): Promise<BrokerPosition[]> {
    return [...this.positions];
  }

  async getOrderByClientId(clientOrderId: string): Promise<BrokerOrder | null> {
    return this.orders.get(clientOrderId) ?? null;
  }

  async getQuote(symbol: string): Promise<Quote> {
    return (
      this.quotes.get(symbol) ?? {
        symbol,
        bid: 1.2,
        ask: 1.3,
        timestamp: new Date(),
        delta: -0.2,
      }
    );
  }
}

import type {
  BrokerAccount,
  BrokerAdapter,
  BrokerOrder,
  BrokerPosition,
  Quote,
  SubmitOrderRequest,
} from "./types";

/** Production placeholder. Never talks to a broker and never accepts orders. */
export class FailClosedBrokerAdapter implements BrokerAdapter {
  readonly paper = true;

  private refuse(): never {
    throw new Error("broker token missing; fail closed");
  }

  async submitOrder(_request: SubmitOrderRequest): Promise<BrokerOrder> {
    this.refuse();
  }
  async closePosition(): Promise<BrokerOrder> {
    this.refuse();
  }
  async getPositions(): Promise<BrokerPosition[]> {
    this.refuse();
  }
  async getOrderByClientId(): Promise<BrokerOrder | null> {
    this.refuse();
  }
  async getOrderByBrokerId(): Promise<BrokerOrder | null> {
    this.refuse();
  }
  async getQuote(symbol: string): Promise<Quote> {
    return { symbol, bid: null, ask: null, timestamp: null, delta: null };
  }
  async getAccount(): Promise<BrokerAccount> {
    return { equity: null, lastEquity: null, cash: null, buyingPower: null };
  }
  async listContracts(): Promise<string[]> {
    return [];
  }
  async getOpenOrders(): Promise<BrokerOrder[]> {
    this.refuse();
  }
  async cancelOrder(): Promise<void> {
    this.refuse();
  }
}

export interface BrokerOrder {
  clientOrderId: string;
  brokerOrderId: string;
  symbol: string;
  qty: number;
  filledQty?: number;
  side: string;
  status: string;
  submittedAt: Date;
  filledAt?: Date | null;
  orderType: string;
  limitPrice?: number | null;
}

export interface BrokerPosition {
  symbol: string;
  qty: number;
  assetClass: string;
  avgEntryPrice: number;
}

export interface SubmitOrderRequest {
  symbol: string;
  qty: number;
  side: string;
  clientOrderId: string;
  orderType: string;
  timeInForce: string;
  limitPrice?: number | null;
}

export interface Quote {
  symbol: string;
  bid: number | null;
  ask: number | null;
  timestamp: Date | null;
  delta: number | null;
}

export interface BrokerAccount {
  equity: number | null;
  lastEquity: number | null;
  cash: number | null;
  buyingPower: number | null;
}

export interface BrokerAdapter {
  readonly paper: boolean;
  submitOrder(request: SubmitOrderRequest): Promise<BrokerOrder>;
  closePosition(
    symbol: string,
    clientOrderId: string,
    limitPrice: number,
    qty: number,
    side: string,
  ): Promise<BrokerOrder>;
  getPositions(): Promise<BrokerPosition[]>;
  getOrderByClientId(clientOrderId: string): Promise<BrokerOrder | null>;
  getOrderByBrokerId(brokerOrderId: string): Promise<BrokerOrder | null>;
  getQuote(symbol: string): Promise<Quote>;
  getAccount(): Promise<BrokerAccount>;
  listContracts(underlying: string, right: "P" | "C"): Promise<string[]>;
  getOpenOrders(): Promise<BrokerOrder[]>;
  cancelOrder(brokerOrderId: string): Promise<void>;
}

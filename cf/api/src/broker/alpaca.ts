import { assertNotLiveUrl, tradingBaseUrl } from "./endpoints";
import { assertBuyToClose, assertOpeningSide } from "./sides";
import type {
  BrokerAccount,
  BrokerAdapter,
  BrokerOrder,
  BrokerPosition,
  Quote,
  SubmitOrderRequest,
} from "./types";

export class LiveTradingDisabled extends Error {
  constructor(message = "Live Alpaca trading requires an explicit per-account opt-in.") {
    super(message);
    this.name = "LiveTradingDisabled";
  }
}

export class MarketOrderRejected extends Error {
  constructor(message = "options orders must be limit orders") {
    super(message);
    this.name = "MarketOrderRejected";
  }
}

interface AlpacaAuth {
  apiKey?: string;
  secretKey?: string;
  oauthToken?: string;
}

export class AlpacaBrokerAdapter implements BrokerAdapter {
  readonly paper: boolean;
  private readonly baseUrl: string;
  private readonly auth: AlpacaAuth;

  constructor(
    auth: AlpacaAuth,
    options: {
      paper?: boolean;
      liveOptIn?: boolean;
      urlOverride?: string | null;
    } = {},
  ) {
    const paper = options.paper ?? true;
    const liveOptIn = options.liveOptIn ?? false;
    if (!paper && !liveOptIn) {
      throw new LiveTradingDisabled();
    }
    this.paper = paper;
    this.auth = auth;
    this.baseUrl = tradingBaseUrl(paper, options.urlOverride);
    assertNotLiveUrl(this.baseUrl);
  }

  private headers(): Record<string, string> {
    if (this.auth.oauthToken) {
      return {
        Authorization: `Bearer ${this.auth.oauthToken}`,
        "Content-Type": "application/json",
      };
    }
    return {
      "APCA-API-KEY-ID": this.auth.apiKey ?? "",
      "APCA-API-SECRET-KEY": this.auth.secretKey ?? "",
      "Content-Type": "application/json",
    };
  }

  async submitOrder(request: SubmitOrderRequest): Promise<BrokerOrder> {
    if (request.orderType !== "limit") {
      throw new MarketOrderRejected();
    }
    if (request.limitPrice == null) {
      throw new MarketOrderRejected("limit price is required");
    }
    assertOpeningSide(request.side);
    const response = await fetch(`${this.baseUrl}/v2/orders`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        symbol: request.symbol,
        qty: String(request.qty),
        side: request.side,
        type: "limit",
        time_in_force: request.timeInForce || "day",
        limit_price: String(request.limitPrice),
        client_order_id: request.clientOrderId,
      }),
    });
    if (!response.ok) {
      throw new Error(`broker submit failed: ${response.status}`);
    }
    const body = (await response.json()) as Record<string, unknown>;
    return {
      clientOrderId: request.clientOrderId,
      brokerOrderId: String(body.id ?? ""),
      symbol: request.symbol,
      qty: Number(request.qty),
      side: request.side,
      status: String(body.status ?? "submitted"),
      submittedAt: new Date(),
      orderType: "limit",
      limitPrice: request.limitPrice,
    };
  }

  async closePosition(
    symbol: string,
    clientOrderId: string,
    limitPrice: number,
    qty: number,
    side: string,
  ): Promise<BrokerOrder> {
    await assertBuyToClose(this, symbol, side);
    if (limitPrice == null) {
      throw new MarketOrderRejected("limit price is required");
    }
    const response = await fetch(`${this.baseUrl}/v2/orders`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        symbol,
        qty: String(qty),
        side,
        type: "limit",
        time_in_force: "day",
        limit_price: String(limitPrice),
        client_order_id: clientOrderId,
      }),
    });
    if (!response.ok) {
      throw new Error(`broker close failed: ${response.status}`);
    }
    const body = (await response.json()) as Record<string, unknown>;
    return {
      clientOrderId,
      brokerOrderId: String(body.id ?? ""),
      symbol,
      qty,
      side,
      status: String(body.status ?? "submitted"),
      submittedAt: new Date(),
      orderType: "limit",
      limitPrice,
    };
  }

  async getOpenOrders(): Promise<BrokerOrder[]> {
    const response = await fetch(`${this.baseUrl}/v2/orders?status=open`, {
      headers: this.headers(),
    });
    if (!response.ok) {
      throw new Error(`open orders failed: ${response.status}`);
    }
    const body = (await response.json()) as Array<Record<string, unknown>>;
    return body.map((row) => ({
      clientOrderId: String(row.client_order_id ?? ""),
      brokerOrderId: String(row.id ?? ""),
      symbol: String(row.symbol ?? ""),
      qty: Number(row.qty ?? 0),
      filledQty: Number(row.filled_qty ?? 0),
      side: String(row.side ?? ""),
      status: String(row.status ?? ""),
      submittedAt: new Date(),
      filledAt: row.filled_at ? new Date(String(row.filled_at)) : null,
      orderType: String(row.type ?? "limit"),
      limitPrice: row.limit_price == null ? null : Number(row.limit_price),
    }));
  }

  async listContracts(underlying: string, right: "P" | "C"): Promise<string[]> {
    const response = await fetch(
      `${this.baseUrl}/v2/options/contracts?underlying_symbols=${encodeURIComponent(underlying)}&type=${right === "P" ? "put" : "call"}&limit=20`,
      { headers: this.headers() },
    );
    if (!response.ok) {
      return [];
    }
    const body = (await response.json()) as {
      option_contracts?: Array<{ symbol?: string }>;
    };
    return (body.option_contracts ?? [])
      .map((row) => String(row.symbol ?? ""))
      .filter(Boolean);
  }

  async getPositions(): Promise<BrokerPosition[]> {
    const response = await fetch(`${this.baseUrl}/v2/positions`, {
      headers: this.headers(),
    });
    if (!response.ok) {
      throw new Error(`positions failed: ${response.status}`);
    }
    const body = (await response.json()) as Array<Record<string, unknown>>;
    return body.map((pos) => ({
      symbol: String(pos.symbol ?? ""),
      qty: Number(pos.qty ?? 0),
      assetClass: String(pos.asset_class ?? ""),
      avgEntryPrice: Number(pos.avg_entry_price ?? 0),
    }));
  }

  async getOrderByClientId(clientOrderId: string): Promise<BrokerOrder | null> {
    const url = `${this.baseUrl}/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientOrderId)}`;
    const response = await fetch(url, { headers: this.headers() });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`order status failed: ${response.status}`);
    }
    const body = (await response.json()) as Record<string, unknown>;
    return this.mapOrder(clientOrderId, body);
  }

  async getOrderByBrokerId(brokerOrderId: string): Promise<BrokerOrder | null> {
    const response = await fetch(`${this.baseUrl}/v2/orders/${encodeURIComponent(brokerOrderId)}`, {
      headers: this.headers(),
    });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`order status failed: ${response.status}`);
    }
    const body = (await response.json()) as Record<string, unknown>;
    return this.mapOrder(String(body.client_order_id ?? ""), body);
  }

  private mapOrder(clientOrderId: string, body: Record<string, unknown>): BrokerOrder {
    return {
      clientOrderId,
      brokerOrderId: String(body.id ?? ""),
      symbol: String(body.symbol ?? ""),
      qty: Number(body.qty ?? 0),
      filledQty: Number(body.filled_qty ?? 0),
      side: String(body.side ?? ""),
      status: String(body.status ?? ""),
      submittedAt: new Date(),
      filledAt: body.filled_at ? new Date(String(body.filled_at)) : null,
      orderType: String(body.type ?? "limit"),
      limitPrice: body.limit_price == null ? null : Number(body.limit_price),
    };
  }

  async getQuote(symbol: string): Promise<Quote> {
    const response = await fetch(
      `${this.baseUrl}/v2/options/quotes/latest?symbols=${encodeURIComponent(symbol)}`,
      { headers: this.headers() },
    );
    if (!response.ok) {
      return { symbol, bid: null, ask: null, timestamp: null, delta: null };
    }
    const body = (await response.json()) as {
      quotes?: Record<string, { bp?: number; ap?: number; t?: string }>;
    };
    const quote = body.quotes?.[symbol];
    let delta: number | null = null;
    const snap = await fetch(
      `${this.baseUrl}/v2/options/snapshots?symbols=${encodeURIComponent(symbol)}`,
      { headers: this.headers() },
    );
    if (snap.ok) {
      const snapBody = (await snap.json()) as {
        snapshots?: Record<string, { greeks?: { delta?: number } }>;
      };
      delta = snapBody.snapshots?.[symbol]?.greeks?.delta ?? null;
    }
    return {
      symbol,
      bid: quote?.bp ?? null,
      ask: quote?.ap ?? null,
      timestamp: quote?.t ? new Date(quote.t) : null,
      delta,
    };
  }

  async cancelOrder(brokerOrderId: string): Promise<void> {
    const response = await fetch(
      `${this.baseUrl}/v2/orders/${encodeURIComponent(brokerOrderId)}`,
      { method: "DELETE", headers: this.headers() },
    );
    if (!response.ok && response.status !== 404) {
      throw new Error(`broker cancel failed: ${response.status}`);
    }
  }

  async getAccount(): Promise<BrokerAccount> {
    const response = await fetch(`${this.baseUrl}/v2/account`, {
      headers: this.headers(),
    });
    if (!response.ok) {
      return { equity: null, lastEquity: null, cash: null, buyingPower: null };
    }
    const body = (await response.json()) as Record<string, unknown>;
    return {
      equity: body.equity == null ? null : Number(body.equity),
      lastEquity: body.last_equity == null ? null : Number(body.last_equity),
      cash: body.cash == null ? null : Number(body.cash),
      buyingPower: body.buying_power == null ? null : Number(body.buying_power),
    };
  }
}

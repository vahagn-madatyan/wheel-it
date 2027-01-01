export class LLMError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LLMError";
  }
}

export interface LLMConfig {
  enabled: boolean;
  perUserSpendingCapUsd: number;
}

export const DEFAULT_LLM_CONFIG: LLMConfig = {
  enabled: false,
  perUserSpendingCapUsd: 1,
};

export class LLMClient {
  private readonly spent = new Map<string, number>();
  constructor(
    readonly config: LLMConfig = DEFAULT_LLM_CONFIG,
    private readonly estimateCost: (prompt: string) => number = () => 0,
  ) {}

  complete(prompt: string, userId: string): string {
    if (!this.config.enabled) {
      throw new LLMError("LLM layer is disabled");
    }
    const cost = this.estimateCost(prompt);
    const next = (this.spent.get(userId) ?? 0) + cost;
    if (next > this.config.perUserSpendingCapUsd) {
      throw new LLMError("per-user LLM spending cap exceeded");
    }
    this.spent.set(userId, next);
    return `[stub:${userId}] ${prompt.slice(0, 80)}`;
  }
}

export function marketDataShareAllowed(flag: string | undefined): boolean {
  return flag === "1" || flag === "true";
}

export function assertMarketDataShareAllowed(flag: string | undefined): void {
  if (!marketDataShareAllowed(flag)) {
    throw new Error(
      "Sharing market data with other users is disabled. The free feed is not licensed for redistribution.",
    );
  }
}

export function researchOnlyMcpGuard(action: string): void {
  const forbidden = new Set([
    "place_order",
    "submit_order",
    "cancel_order",
    "liquidate",
    "close_position",
    "market_sell",
  ]);
  if (forbidden.has(action)) {
    throw new Error("MCP servers may only be used for research and must never place orders");
  }
}

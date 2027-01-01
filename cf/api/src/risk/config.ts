export interface RiskConfig {
  paperOnly: boolean;
  defaultBudget: number;
  maxContractsPerSymbol: number;
  maxOpenPositions: number;
  putDeltaMin: number;
  putDeltaMax: number;
  callDeltaMin: number;
  callDeltaMax: number;
  earningsExclusionDays: number;
  dailyLossLimit: number;
  maxPositionNotional: number;
  maxDailyNotional: number;
  quoteMaxAgeSeconds: number;
  requireHumanApproval: boolean;
  autoApprove: boolean;
  autoApproveMaxNotional: number;
  approvalTtlSeconds: number;
  liveTradingOptInDefault: boolean;
  limitPriceBoundBps: number;
}

export const DEFAULT_RISK_CONFIG: RiskConfig = {
  paperOnly: true,
  defaultBudget: 10_000,
  maxContractsPerSymbol: 1,
  maxOpenPositions: 5,
  putDeltaMin: 0.15,
  putDeltaMax: 0.25,
  callDeltaMin: 0.15,
  callDeltaMax: 0.25,
  earningsExclusionDays: 7,
  dailyLossLimit: 200,
  maxPositionNotional: 10_000,
  maxDailyNotional: 10_000,
  quoteMaxAgeSeconds: 900,
  requireHumanApproval: true,
  autoApprove: false,
  autoApproveMaxNotional: 2_000,
  approvalTtlSeconds: 15 * 60,
  liveTradingOptInDefault: false,
  limitPriceBoundBps: 100,
};

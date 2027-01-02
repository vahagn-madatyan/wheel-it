/** Response shapes of the same-origin Worker API (`cf/api/src/index.ts`). */

export interface Account {
  buying_power: number;
  cash: number;
  portfolio_value: number;
  capital_at_risk: number;
  budget: number | null;
  budget_confirmed?: boolean;
  paper?: boolean;
}

export interface Position {
  symbol: string;
  qty: number;
  avgEntryPrice: number;
  assetClass: string;
}

export interface WheelLeg {
  type: string;
  symbol: string;
  qty: number;
}

export interface WheelUnderlying {
  type: string;
  symbol: string;
  qty: number;
  positions?: WheelLeg[];
}

export interface PositionsResponse {
  positions: Position[];
  wheel_state: Record<string, WheelUnderlying>;
}

export interface Approval {
  approval_id: string;
  client_order_id?: string;
  status: string;
  symbol: string | null;
  intent_type: string | null;
  limit_price: number | null;
  expires_at: string;
  createdAt?: string;
  decidedAt?: string | null;
  reasons?: string[];
}

export interface ApprovalsResponse {
  approvals: Approval[];
}

export interface Order {
  clientOrderId: string;
  symbol: string;
  intentType: string;
  status: string;
  qty: number;
  filledQty?: number;
  limitPrice?: number | null;
  sentLimitPrice?: number | null;
  createdAt: string;
  submittedAt?: string | null;
  filledAt?: string | null;
  brokerOrderId?: string | null;
  approvalId?: string | null;
  rejectReasons?: string[];
}

export interface OrdersResponse {
  orders: Order[];
}

export interface KillSwitchResponse {
  tripped: boolean;
  global: { tripped: boolean; reason: string | null };
  accounts: Array<{ account_id: string; kill_switch: boolean; reason: string | null }>;
}

export interface KillSwitchResult {
  tripped: boolean;
  account_id?: string;
  canceled?: string[];
  cancel_errors?: string[];
}

export interface Budget {
  confirmed: boolean;
  budget?: number;
  suggested_budget?: number;
}

export interface Features {
  alpaca_oauth?: boolean;
  paper_only?: boolean;
  dev_user_switch?: boolean;
  free_plan_unavailable?: string[];
}

export interface KeyStatus {
  providers: Array<{ provider: string; key_name: string; masked?: string }>;
}

export interface RiskLimits {
  paper_only?: boolean;
  max_contracts_per_symbol?: number;
  max_open_positions?: number;
  max_position_notional?: number;
  max_daily_notional?: number;
  put_delta_min?: number;
  put_delta_max?: number;
  call_delta_min?: number;
  call_delta_max?: number;
  approval_ttl_seconds?: number;
  quote_max_age_seconds?: number;
}

export type ProposalChoice = "sell_put" | "sell_call" | "close_position";

export interface ProposalResult {
  status: string;
  approval_id?: string | null;
  client_order_id?: string;
  reasons?: string[] | null;
  limit_price?: number | null;
}

export interface ChainRow {
  symbol?: string;
  strike: number;
  bid: number;
  ask: number;
  delta: number | null;
  iv?: number | null;
  oi?: number;
  volume?: number;
  premYield?: number;
  dte?: number;
  itm?: boolean;
  putScore: number;
  rec: string;
}

export interface StockRow {
  symbol: string;
  name: string;
  price: number;
  pe?: number | null;
  roe?: number | null;
  netMargin?: number | null;
  dividendYield?: number | null;
  earningsDate?: string | null;
  earningsDays?: number | null;
  premiumYield?: number | null;
  wheelScore?: number;
  premiumScore?: number;
  liquidityScore?: number;
  stabilityScore?: number;
  fundamentalsScore?: number;
  chain?: { expiry: string; puts: ChainRow[] };
}

export interface PutScreenResults {
  results: StockRow[];
  skipped?: Array<{ symbol: string; reason: string }>;
}

export interface CallScreenResults {
  symbol: string;
  cost_basis: number;
  expiry: string;
  calls: ChainRow[];
}

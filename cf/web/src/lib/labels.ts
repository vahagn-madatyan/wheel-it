/** Plain-language labels for server enums and reasons. */

export type Tone = "neutral" | "info" | "gain" | "loss" | "warning";

const ACTION: Record<string, string> = {
  sell_put: "Sell put",
  sell_call: "Sell covered call",
  close_position: "Close position",
  liquidate: "Close position",
};

function sentence(raw: string): string {
  const text = raw.replace(/_/g, " ").trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : text;
}

export function actionLabel(intent: string | null | undefined): string {
  return intent ? (ACTION[intent] ?? sentence(intent)) : "Unknown action";
}

export interface StatusInfo {
  label: string;
  tone: Tone;
  /** Filter group in the Ledger. */
  group: "approval" | "working" | "filled" | "canceled" | "rejected" | "expired";
}

const STATUS: Record<string, StatusInfo> = {
  pending_approval: { label: "To approve", tone: "warning", group: "approval" },
  approved: { label: "Approved, not sent", tone: "warning", group: "approval" },
  submitting: { label: "Sending", tone: "info", group: "working" },
  submitted: { label: "Working", tone: "info", group: "working" },
  accepted: { label: "Working", tone: "info", group: "working" },
  partially_filled: { label: "Partly filled", tone: "info", group: "working" },
  filled: { label: "Filled", tone: "gain", group: "filled" },
  canceled: { label: "Canceled", tone: "neutral", group: "canceled" },
  cancelled: { label: "Canceled", tone: "neutral", group: "canceled" },
  rejected: { label: "Rejected", tone: "loss", group: "rejected" },
  failed: { label: "Failed", tone: "loss", group: "rejected" },
  expired: { label: "Expired", tone: "neutral", group: "expired" },
};

export function statusInfo(status: string): StatusInfo {
  return STATUS[status] ?? { label: sentence(status), tone: "neutral", group: "working" };
}

export const STATUS_GROUPS: Array<{ value: StatusInfo["group"] | "all"; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "approval", label: "Not sent yet" },
  { value: "working", label: "Working" },
  { value: "filled", label: "Filled" },
  { value: "canceled", label: "Canceled" },
  { value: "rejected", label: "Rejected" },
  { value: "expired", label: "Expired" },
];

/** What the server records when the daily loss limit, not a person, stops trading. */
export const AUTOMATIC_STOP = "daily-loss kill switch";

/** Why trading stopped. A reason someone typed is shown as they wrote it. */
export function stopReason(raw: string): string {
  return raw === AUTOMATIC_STOP ? "The daily loss limit was reached." : raw;
}

function dollars(raw: string): string {
  return Number(raw).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** Exact server messages, without their `; fail closed` suffix. */
const REASONS: Record<string, string> = {
  "account budget unconfirmed": "Your budget is not confirmed yet.",
  "account budget unavailable": "Your budget could not be read.",
  "account budget missing": "Your budget could not be read.",
  "broker keys not configured": "No Alpaca paper keys are saved.",
  "broker token missing": "No Alpaca paper keys are saved.",
  "no keys stored": "No Alpaca paper keys are saved.",
  "alpaca paper keys incomplete": "Save both the paper API key and the paper secret.",
  "paper account verify failed": "Alpaca could not be reached to check the keys.",
  "invalid credentials": "Alpaca did not accept these paper keys.",
  "account unavailable": "Alpaca did not return account values.",
  "account equity or P&L missing": "Alpaca did not return account values.",
  "daily P&L is missing": "Today's profit and loss is not available.",
  "Massive API key missing": "The stock data source is not set up on the server.",
  "Massive free plan rate limit reached; retry in a minute":
    "The stock data limit was reached. Try again in a minute.",
  "Massive request failed": "The stock data source did not respond.",
  "Massive endpoint not authorized": "The stock data source refused the request.",
  "Finnhub API key missing": "No Finnhub key is saved, so earnings dates are unavailable.",
  "Finnhub rate limit reached; retry shortly":
    "The earnings data limit was reached. Try again shortly.",
  "Alpaca options feed rate-limited; retry shortly":
    "The options data limit was reached. Try again shortly.",
  "covered-call cost basis missing":
    "You need at least 100 shares with a known average entry price.",
  "sell_call requires assigned shares": "You need at least 100 shares of this stock.",
  "no covered call at or above cost basis":
    "No call strikes are at or above your average entry price.",
  "close_position requires a held short option": "There is no sold option to close.",
  "close_position requires a held position": "There is no position to close.",
  "no server contract available": "No suitable contract is available right now.",
  "quote or greeks missing": "The option quote is missing or incomplete.",
  "fresh quote is missing": "There is no current option quote.",
  "quote is invalid": "The option quote is not usable.",
  "quote is stale": "The option quote is too old.",
  "quote timestamp is missing": "The option quote has no timestamp.",
  "quote timestamp is in the future": "The option quote has an invalid timestamp.",
  "delta is missing": "The option's delta is missing.",
  "earnings date missing": "The next earnings date is not available.",
  "earnings date is missing": "The next earnings date is not available.",
  "market calendar unavailable": "Market hours could not be checked.",
  "limit price is outside the configured bound":
    "The bid and ask are too far apart to set a safe limit price.",
  "approved limit price missing": "The approved limit price is missing.",
  "fresh quote cannot meet the approved sell limit":
    "The price has dropped below the approved limit.",
  "fresh quote cannot meet the approved buy limit": "The price has risen above the approved limit.",
  "approval expired": "This approval expired.",
  "approval expired at market close": "This approval expired at market close.",
  "approval is expired": "This approval expired.",
  "approval is approved": "This order was already approved.",
  "approval is rejected": "This order was already rejected.",
  "approval not found": "This approval no longer exists.",
  "max contracts per symbol would be exceeded":
    "You already have the maximum number of contracts on this stock.",
  "max daily notional would be exceeded": "This would go over today's order limit.",
  "insufficient remaining budget": "There is not enough budget left for this order.",
  "order notional exceeds default budget": "This order is larger than the per-order limit.",
  "submit refused because another order on this underlying is still open":
    "Another order on this stock is still open.",
  "daily-loss kill switch: loss limit reached":
    "The daily loss limit was reached, so the kill switch stopped trading.",
  "fetch failed": "The server could not reach the broker or data source.",
  "Account kill switch is tripped": "Trading is stopped: this account's kill switch is on.",
  "Global kill switch is tripped": "Trading is stopped: the global kill switch is on.",
  "budget must be greater than 0": "Enter a budget greater than $0.",
  "symbols are required": "Enter at least one ticker.",
  "cross-origin request rejected": "The server refused this request. Reload the page and try again.",
  "internal error": "Something went wrong on the server.",
  "filtered by preset": "Did not match this preset.",
};

const PATTERNS: Array<[RegExp, (match: RegExpExecArray) => string]> = [
  [/^earnings missing for ([A-Z0-9.]+)$/, (m) => `No earnings date is available for ${m[1]}.`],
  [/^quote missing for ([A-Z0-9.]+)$/, (m) => `No current price is available for ${m[1]}.`],
  [
    /^Massive (?:reference|price history) missing for ([A-Z0-9.]+)$/,
    (m) => `No stock data is available for ${m[1]}.`,
  ],
  [/^Massive request failed \(\d{3}\)$/, () => "The stock data source did not respond."],
  [
    /^option (?:contracts|snapshots|chain) (?:failed|missing) for ([A-Z0-9.]+)$/,
    (m) => `No option chain is available for ${m[1]}.`,
  ],
  [/^(put|call) quotes missing for ([A-Z0-9.]+)$/, (m) => `No ${m[1]} quotes are available for ${m[2]}.`],
  [/^no valid expiry for ([A-Z0-9.]+)$/, (m) => `No usable expiration date is available for ${m[1]}.`],
  [
    /^open positions (\d+) already at max \((\d+)\)$/,
    (m) => `You have ${m[1]} open positions. The maximum is ${m[2]}.`,
  ],
  [
    /^position notional ([\d.]+) exceeds max ([\d.]+)$/,
    (m) => `This order needs ${dollars(m[1]!)}. The limit per position is ${dollars(m[2]!)}.`,
  ],
  [
    /^qty (\d+) exceeds max contracts per symbol \((\d+)\)$/,
    (m) => `This order is for ${m[1]} contracts. The maximum per stock is ${m[2]}.`,
  ],
  [
    /^delta ([\d.]+) outside allowed range ([\d.]+)-([\d.]+)$/,
    (m) => `The option's delta is ${m[1]}. It must be between ${m[2]} and ${m[3]}.`,
  ],
  [/^earnings within (\d+) days$/, (m) => `Earnings are within ${m[1]} days.`],
  [/^open orders failed: \d{3}$/, () => "Alpaca did not return your open orders."],
  [/^order status failed: \d{3}$/, () => "Alpaca did not return the order status."],
];

/** Unknown messages are shown as the server wrote them rather than hidden. */
export function reasonText(raw: string): string {
  const base = raw.trim().replace(/;?\s*fail closed$/i, "").trim();
  if (!base) return "The server refused this to be safe and gave no other reason.";
  const known = REASONS[base];
  if (known) return known;
  for (const [pattern, render] of PATTERNS) {
    const match = pattern.exec(base);
    if (match) return render(match);
  }
  const text = sentence(base);
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

export interface Explained {
  reasons: string[];
  /** Where the user can fix it, when there is such a place. */
  fix: { href: string; label: string } | null;
}

/** Turns a failed request into readable reasons plus a place to fix it. */
export function explain(raw: string[]): Explained {
  const reasons = [...new Set(raw.filter(Boolean).map(reasonText))];
  const text = raw.join(" ").toLowerCase();
  let fix: Explained["fix"] = null;
  if (text.includes("budget unconfirmed") || text.includes("budget unavailable")) {
    fix = { href: "/settings#budget", label: "Confirm budget" };
  } else if (/broker (keys|token)|paper keys incomplete|no keys stored/.test(text)) {
    fix = { href: "/settings#alpaca", label: "Add paper keys" };
  } else if (text.includes("finnhub api key missing")) {
    fix = { href: "/settings#finnhub", label: "Add Finnhub key" };
  } else if (text.includes("kill switch")) {
    fix = { href: "/kill-switch", label: "Open kill switch" };
  }
  return { reasons, fix };
}

import { AsyncLocalStorage } from "node:async_hooks";
import { AuthError } from "../auth/access";
import { LiveEndpointRefused } from "../broker/endpoints";
import { safeLog } from "../crypto/redact";
import { LimitPriceError } from "../gateway/limitPrice";
import { OauthRedirectError } from "../oauth/alpaca";
import { PaperOnlyBootError } from "../paperOnly";
import { ProposalError } from "../proposals";
import { MissingRiskSource } from "../sources";

const requestIds = new AsyncLocalStorage<string>();

const SAFE_MESSAGES = new Set([
  "not found",
  "unauthorized",
  "internal error",
  "refusing to boot",
  "refusing to boot: PAPER_ONLY is false without live opt-in",
  "invalid provider",
  "invalid key_name",
  "live trading requires explicit per-account opt-in",
  "no keys stored",
  "invalid credentials",
  "account_id is required; fail closed",
  "account budget unavailable; fail closed",
  "account budget missing; fail closed",
  "account budget unconfirmed; fail closed",
  "cross-origin request rejected",
  "budget confirmation is required",
  "budget must be greater than 0",
  "symbols are required",
  "covered-call cost basis missing; fail closed",
  "client cannot author order intents",
  "broker keys not configured",
  "broker keys not configured; fail closed",
  "Massive API key missing; fail closed",
  "Massive free plan rate limit reached; retry in a minute",
  "Massive endpoint not authorized; fail closed",
  "Massive paid snapshot endpoint refused; fail closed",
  "Massive request failed; fail closed",
  "Finnhub API key missing; fail closed",
  "Finnhub rate limit reached; retry shortly",
  "Alpaca options feed rate-limited; retry shortly",
  "live Alpaca endpoint refused; fail closed",
  "account unavailable",
  "oauth client is not configured",
  "paper account verify host refused; fail closed",
  "alpaca paper keys incomplete; fail closed",
  "paper account verify failed; fail closed",
  "invalid oauth state",
  "oauth state expired",
  "oauth redirect URI is not configured",
  "oauth redirect URI is invalid",
  "oauth redirect URI path is invalid",
  "redirect_uri is not allowed",
  "oauth token exchange failed",
  "oauth token missing",
  "underlying is required",
  "proposal choice is required",
  "close_position requires a held short option",
  "sell_call requires assigned shares",
  "no server contract available; fail closed",
  "quote or greeks missing; fail closed",
  "account equity or P&L missing; fail closed",
  "earnings date missing; fail closed",
  "close_position requires a held position; fail closed",
  "close qty exceeds held qty; fail closed",
  "close side must match the held short; fail closed",
  "broker token missing; fail closed",
  "market calendar unavailable; fail closed",
  "fresh quote is missing; fail closed",
  "quote is invalid; fail closed",
  "limit price is outside the configured bound",
  "approved limit price missing; fail closed",
  "fresh quote cannot meet the approved sell limit; fail closed",
  "fresh quote cannot meet the approved buy limit; fail closed",
  "paper mode is required; live trading is disabled",
  "live orders are impossible without per-account opt-in",
  "ledger entry missing for approval",
  "intent does not match approved order",
  "cannot approve another user's order",
  "cannot submit another user's order",
  "approval not found",
  "approval expired",
  "approval is approved",
  "submit refused because another order on this underlying is still open",
  "paper_only: live trading is disabled",
  "quantity must be positive",
  "side does not match opening intent",
  "side does not match close intent",
  "max contracts per symbol would be exceeded",
  "max daily notional would be exceeded",
  "insufficient remaining budget",
  "order notional exceeds default budget",
  "daily P&L is missing; fail closed",
  "quote timestamp is missing; fail closed",
  "delta is missing; fail closed",
  "earnings date is missing; fail closed",
  "quote timestamp is in the future; fail closed",
  "quote is stale; fail closed",
  "daily-loss kill switch: loss limit reached",
  "Global kill switch is tripped",
  "Account kill switch is tripped",
  "malformed token",
  "missing Access JWT",
  "token expired",
  "invalid audience",
  "missing sub claim",
  "Access team domain is not configured",
  "invalid issuer",
  "missing kid",
  "unable to load Access certs",
  "no Access signing key",
  "invalid Access JWT",
  "fail closed",
  "live endpoint refused",
]);

const SAFE_PATTERNS = [
  /^client cannot author [A-Za-z_]+$/,
  /^open orders failed: \d{3}(; fail closed)?$/,
  /^order status failed: \d{3}(; fail closed)?$/,
  /^Massive (reference|price history) missing for [A-Z0-9.]+; fail closed$/,
  /^Massive request failed \(\d{3}\); fail closed$/,
  /^earnings missing for [A-Z0-9.]+; fail closed$/,
  /^option (contracts|snapshots|chain) (failed|missing) for [A-Z0-9.]+; fail closed$/,
  /^(put|call) quotes missing for [A-Z0-9.]+; fail closed$/,
  /^quote missing for [A-Z0-9.]+; fail closed$/,
  /^approval is [a-z_]+$/,
  /^qty \d+ exceeds max contracts per symbol \(\d+\)$/,
  /^open positions \d+ already at max \(\d+\)$/,
  /^position notional [\d.]+ exceeds max [\d.]+$/,
  /^unknown intent_type: [a-z_]+$/,
  /^delta [\d.]+ outside allowed range [\d.]+-[\d.]+$/,
  /^earnings within \d+ days$/,
  /^live Alpaca endpoint refused: [a-z0-9.-]+\. Use paper trading or the local fake\.$/,
];

export function newRequestId(): string {
  return crypto.randomUUID();
}

export function runWithRequestId<T>(requestId: string, fn: () => T): T {
  return requestIds.run(requestId, fn);
}

export function currentRequestId(): string {
  return requestIds.getStore() ?? newRequestId();
}

export function allowlistedMessage(message: string): string | null {
  const base = message.endsWith("; fail closed")
    ? message.slice(0, -"; fail closed".length)
    : message;
  if (SAFE_MESSAGES.has(message) || SAFE_MESSAGES.has(base)) {
    return message;
  }
  if (SAFE_PATTERNS.some((pattern) => pattern.test(message) || pattern.test(base))) {
    return message;
  }
  if (message.startsWith("Global kill switch is tripped")) {
    return "Global kill switch is tripped";
  }
  if (message.startsWith("Account kill switch is tripped")) {
    return "Account kill switch is tripped";
  }
  return null;
}

export function publicReasons(reasons: string[] | null | undefined): string[] | null {
  if (!reasons) {
    return null;
  }
  return reasons.map((reason) => allowlistedMessage(reason) ?? "fail closed");
}

export function errorResponse(code: string, message: string, status: number): Response {
  const requestId = currentRequestId();
  return new Response(JSON.stringify({ code, error: message, request_id: requestId }), {
    status,
    headers: {
      "Content-Type": "application/json",
      "X-Request-Id": requestId,
    },
  });
}

export function logServerError(requestId: string, error: unknown): void {
  const detail =
    error instanceof Error
      ? `${error.name}: ${error.message}${error.stack ? `\n${error.stack}` : ""}`
      : String(error);
  safeLog(`request_id=${requestId} ${detail}`);
}

function failClosedStatus(message: string): number {
  return message.includes("client cannot author") ? 400 : 409;
}

export function responseForCaughtError(error: unknown): Response {
  const requestId = currentRequestId();
  if (error instanceof AuthError) {
    return errorResponse(
      "unauthorized",
      allowlistedMessage(error.message) ?? "unauthorized",
      error.status,
    );
  }
  if (error instanceof ProposalError) {
    return errorResponse(
      error.status === 400 ? "invalid_request" : "fail_closed",
      allowlistedMessage(error.message) ?? "fail closed",
      error.status,
    );
  }
  if (error instanceof OauthRedirectError) {
    return errorResponse(
      "invalid_request",
      allowlistedMessage(error.message) ?? "redirect_uri is not allowed",
      400,
    );
  }
  if (error instanceof PaperOnlyBootError) {
    return errorResponse(
      "boot_refused",
      allowlistedMessage(error.message) ?? "refusing to boot",
      503,
    );
  }
  if (error instanceof LiveEndpointRefused) {
    return errorResponse(
      "live_endpoint_refused",
      allowlistedMessage(error.message) ?? "live endpoint refused",
      500,
    );
  }
  if (error instanceof MissingRiskSource || error instanceof LimitPriceError) {
    const message = allowlistedMessage(error.message) ?? "fail closed";
    return errorResponse("fail_closed", message, 409);
  }
  if (error instanceof Error) {
    const message = allowlistedMessage(error.message);
    if (message) {
      const status = failClosedStatus(message);
      return errorResponse(status === 400 ? "invalid_request" : "fail_closed", message, status);
    }
  }
  logServerError(requestId, error);
  return errorResponse("internal_error", "internal error", 500);
}

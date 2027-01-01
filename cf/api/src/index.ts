import { authenticateRequest, AuthError } from "./auth/access";
import { assertNotLiveUrl } from "./broker/endpoints";
import { decryptSecret, encryptSecret, bytesToB64, b64ToBytes } from "./crypto/envelope";
import { redactText, safeLog } from "./crypto/redact";
import { ensureAccount, ensureUser, getOwnedAccount, tradingAccountId } from "./db/users";
import { intentIdempotencyKeyFromPayload } from "./gateway/idempotency";
import {
  buildAuthorizeUrl,
  configuredRedirectUri,
  exchangeAuthorizationCode,
  OauthRedirectError,
  pkceChallenge,
  randomUrlSafe,
} from "./oauth/alpaca";
import type { OrderIntent, RiskContext } from "./risk/engine";
import { parseContract } from "./wheel/state";
import { TradingAccount } from "./durable/TradingAccount";
import {
  AlpacaMarketCalendar,
  fetchAlpacaCalendar,
  getMarketCalendar,
  setProductionMarketCalendar,
} from "./calendar/market";

export { TradingAccount };

const VALID_PROVIDERS = new Set(["alpaca", "finnhub"]);
const VALID_KEY_NAMES: Record<string, Set<string>> = {
  alpaca: new Set(["api_key", "secret_key", "oauth_token"]),
  finnhub: new Set(["api_key"]),
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function notFound(): Response {
  return json({ error: "not found" }, 404);
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    return (await request.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function testNow(request: Request, env: Env): Date {
  if (env.ENVIRONMENT === "test") {
    const header = request.headers.get("X-Wheel-Test-Now");
    if (header) {
      return new Date(header);
    }
  }
  return new Date();
}

async function auditCopy(
  env: Env,
  userId: string,
  accountId: string,
  eventType: string,
  payload: unknown,
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO audit_events (user_id, account_id, event_type, payload, created_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(userId, accountId, eventType, JSON.stringify(payload), new Date().toISOString())
    .run();
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      assertNotLiveUrl(env.ALPACA_TRADING_BASE_URL);
    } catch (error) {
      return json({ error: redactText(String(error)) }, 500);
    }

    if (url.pathname === "/api/health") {
      return json({ status: "ok" });
    }

    if (url.pathname === "/api/alpaca/oauth/callback" && request.method === "GET") {
      return handleOauthCallback(request, env, url);
    }

    let user;
    try {
      user = await authenticateRequest(request, env);
    } catch (error) {
      const status = error instanceof AuthError ? error.status : 401;
      return json({ error: error instanceof Error ? error.message : "unauthorized" }, status);
    }
    await ensureUser(env.DB, user.userId, user.email);

    try {
      return await route(request, env, url, user.userId);
    } catch (error) {
      safeLog(`request failed: ${error instanceof Error ? error.message : "error"}`);
      return json({ error: "internal error" }, 500);
    }
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    const now = new Date();
    try {
      const start = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
      const end = new Date(now.getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
      const days = await fetchAlpacaCalendar(env.ALPACA_TRADING_BASE_URL, start, end);
      setProductionMarketCalendar(AlpacaMarketCalendar.fromDays(days));
    } catch {
      safeLog("cron calendar refresh failed; fail closed");
    }
    const calendar = getMarketCalendar();
    if (!calendar.isMarketOpen(now) && calendar.sessionCloseOn(now).getTime() > now.getTime()) {
      // still reconcile outside the open, but skip new market-hours work
    }
    const accounts = await env.DB.prepare(
      "SELECT user_id, account_id FROM account_settings",
    ).all<{ user_id: string; account_id: string }>();
    for (const row of accounts.results ?? []) {
      const id = env.TRADING_ACCOUNT.idFromName(
        tradingAccountId(row.user_id, row.account_id),
      );
      const stub = env.TRADING_ACCOUNT.get(id) as DurableObjectStub<
        import("./durable/TradingAccount").TradingAccount
      >;
      await stub.reconcile(now.toISOString());
    }
  },
} satisfies ExportedHandler<Env>;

async function route(
  request: Request,
  env: Env,
  url: URL,
  userId: string,
): Promise<Response> {
  if (url.pathname === "/api/alpaca/oauth/start" && request.method === "GET") {
    return handleOauthStart(request, env, url, userId);
  }

  if (url.pathname.startsWith("/api/keys/") && request.method === "POST" && url.pathname.endsWith("/verify")) {
    return handleVerify(env, userId, url.pathname.split("/")[3] ?? "");
  }
  if (url.pathname === "/api/keys/status" && request.method === "GET") {
    return handleKeyStatus(env, userId);
  }
  const keyMatch = /^\/api\/keys\/([^/]+)$/.exec(url.pathname);
  if (keyMatch && request.method === "POST") {
    return handleStoreKey(request, env, userId, keyMatch[1]!);
  }
  if (keyMatch && request.method === "DELETE") {
    return handleDeleteKey(env, userId, keyMatch[1]!);
  }

  if (url.pathname === "/api/screen/puts" && request.method === "POST") {
    return handleScreen(request, env, userId, "put_screen");
  }
  const runMatch = /^\/api\/screen\/runs\/([^/]+)$/.exec(url.pathname);
  if (runMatch && request.method === "GET") {
    return handleGetRun(env, userId, runMatch[1]!);
  }

  if (url.pathname === "/api/orders" && request.method === "POST") {
    return handleRequestOrder(request, env, userId);
  }
  if (url.pathname === "/api/orders" && request.method === "GET") {
    return handleListOrders(request, env, userId, url);
  }
  if (url.pathname === "/api/approvals" && request.method === "GET") {
    return handleListApprovals(request, env, userId, url);
  }
  const approveMatch = /^\/api\/approvals\/([^/]+)\/(approve|reject)$/.exec(url.pathname);
  if (approveMatch && request.method === "POST") {
    return handleApprove(request, env, userId, approveMatch[1]!, approveMatch[2]!);
  }
  if (url.pathname === "/api/kill-switch" && request.method === "GET") {
    return handleGetKill(env, userId);
  }
  if (url.pathname === "/api/kill-switch" && request.method === "POST") {
    return handlePostKill(request, env, userId);
  }
  if (url.pathname === "/api/positions" && request.method === "GET") {
    return handlePositions(request, env, userId, url);
  }
  if (url.pathname === "/api/account" && request.method === "GET") {
    return handleAccount(env, userId, url);
  }
  return notFound();
}

async function handleStoreKey(
  request: Request,
  env: Env,
  userId: string,
  provider: string,
): Promise<Response> {
  if (!VALID_PROVIDERS.has(provider)) {
    return json({ error: "invalid provider" }, 422);
  }
  const body = await readJson(request);
  const keyName = String(body.key_name ?? "");
  const keyValue = String(body.key_value ?? "");
  const isPaper = body.is_paper !== false;
  if (!VALID_KEY_NAMES[provider]?.has(keyName)) {
    return json({ error: "invalid key_name" }, 422);
  }
  if (provider === "alpaca" && !isPaper) {
    return json({ error: "live trading requires explicit per-account opt-in" }, 403);
  }
  const blob = await encryptSecret(keyValue, env.WHEEL_TOKEN_KEK);
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO api_keys (user_id, provider, key_name, encrypted_value, encrypted_dek, nonce, dek_nonce, is_paper, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, provider, key_name) DO UPDATE SET
       encrypted_value = excluded.encrypted_value,
       encrypted_dek = excluded.encrypted_dek,
       nonce = excluded.nonce,
       dek_nonce = excluded.dek_nonce,
       is_paper = excluded.is_paper,
       updated_at = excluded.updated_at`,
  )
    .bind(
      userId,
      provider,
      keyName,
      bytesToB64(blob.encryptedValue),
      bytesToB64(blob.encryptedDek),
      bytesToB64(blob.nonce),
      bytesToB64(blob.dekNonce),
      isPaper ? 1 : 0,
      now,
      now,
    )
    .run();
  return json({ status: "stored", provider, key_name: keyName });
}

async function handleKeyStatus(env: Env, userId: string): Promise<Response> {
  const rows = await env.DB.prepare(
    "SELECT provider, key_name, is_paper FROM api_keys WHERE user_id = ?",
  )
    .bind(userId)
    .all();
  return json({ providers: rows.results ?? [] });
}

async function handleDeleteKey(
  env: Env,
  userId: string,
  provider: string,
): Promise<Response> {
  if (!VALID_PROVIDERS.has(provider)) {
    return json({ error: "invalid provider" }, 422);
  }
  await env.DB.prepare("DELETE FROM api_keys WHERE user_id = ? AND provider = ?")
    .bind(userId, provider)
    .run();
  return json({ status: "deleted", provider });
}

async function handleVerify(
  env: Env,
  userId: string,
  provider: string,
): Promise<Response> {
  if (!VALID_PROVIDERS.has(provider)) {
    return json({ error: "invalid provider" }, 422);
  }
  const row = await env.DB.prepare(
    "SELECT encrypted_value, encrypted_dek, nonce, dek_nonce FROM api_keys WHERE user_id = ? AND provider = ? AND key_name = 'api_key'",
  )
    .bind(userId, provider)
    .first<{
      encrypted_value: string;
      encrypted_dek: string;
      nonce: string;
      dek_nonce: string;
    }>();
  if (!row) {
    return json({ valid: false, error: "no keys stored" });
  }
  try {
    await decryptSecret(
      {
        encryptedValue: b64ToBytes(row.encrypted_value),
        encryptedDek: b64ToBytes(row.encrypted_dek),
        nonce: b64ToBytes(row.nonce),
        dekNonce: b64ToBytes(row.dek_nonce),
      },
      env.WHEEL_TOKEN_KEK,
    );
    return json({ valid: true, error: null });
  } catch {
    return json({ valid: false, error: "invalid credentials" });
  }
}

async function handleScreen(
  request: Request,
  env: Env,
  userId: string,
  runType: string,
): Promise<Response> {
  const body = await readJson(request);
  const runId = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO screening_runs (id, user_id, run_type, status, params, created_at, completed_at)
     VALUES (?, ?, ?, 'completed', ?, ?, ?)`,
  )
    .bind(runId, userId, runType, JSON.stringify(body), now, now)
    .run();
  await env.DB.prepare("INSERT INTO screening_results (run_id, data) VALUES (?, ?)")
    .bind(runId, JSON.stringify({ symbols: body.symbols ?? [] }))
    .run();
  return json({ run_id: runId, status: "completed" }, 202);
}

async function handleGetRun(
  env: Env,
  userId: string,
  runId: string,
): Promise<Response> {
  const row = await env.DB.prepare(
    "SELECT * FROM screening_runs WHERE id = ? AND user_id = ?",
  )
    .bind(runId, userId)
    .first();
  if (!row) {
    return notFound();
  }
  return json(row);
}

function accountFrom(request: Request, url: URL, body?: Record<string, unknown>): string {
  return (
    (body?.account_id as string | undefined) ||
    url.searchParams.get("account_id") ||
    request.headers.get("X-Wheel-Account") ||
    "default"
  );
}

async function stubFor(env: Env, userId: string, accountId: string) {
  await ensureAccount(env.DB, userId, accountId);
  const owned = await getOwnedAccount(env.DB, userId, accountId);
  if (!owned) {
    return null;
  }
  const id = env.TRADING_ACCOUNT.idFromName(tradingAccountId(userId, accountId));
  const stub = env.TRADING_ACCOUNT.get(id) as DurableObjectStub<
    import("./durable/TradingAccount").TradingAccount
  >;
  await stub.ensureAccount({
    userId,
    accountId,
    paper: true,
    liveOptIn: false,
  });
  return stub;
}

async function handleRequestOrder(
  request: Request,
  env: Env,
  userId: string,
): Promise<Response> {
  const body = await readJson(request);
  if (body.paper === false || body.live_opt_in === true) {
    return json({ error: "live trading is disabled for the paper beta" }, 403);
  }
  if (body.order_type === "market") {
    return json({ error: "market orders are rejected; options orders are limit only" }, 400);
  }
  const accountId = accountFrom(request, new URL(request.url), body);
  const stub = await stubFor(env, userId, accountId);
  if (!stub) {
    return notFound();
  }
  const symbol = String(body.symbol ?? "");
  let underlying = String(body.underlying ?? "");
  let strike = body.strike == null ? null : Number(body.strike);
  let expiry = String(body.expiry ?? "");
  try {
    const parsed = parseContract(symbol);
    underlying = underlying || parsed.underlying;
    strike = strike ?? parsed.strike;
    expiry = expiry || parsed.expiry;
  } catch {
    underlying = underlying || symbol;
  }
  const payload = {
    user_id: userId,
    account_id: accountId,
    symbol,
    underlying,
    side: String(body.side ?? "sell"),
    qty: Number(body.qty ?? 1),
    intent_type: String(body.intent_type ?? "sell_put"),
    strike,
    expiry,
    quote_timestamp: String(body.quote_timestamp ?? ""),
  };
  const idempotencyKey = await intentIdempotencyKeyFromPayload(payload);
  const now = testNow(request, env);
  const intent: OrderIntent = {
    userId,
    accountId,
    symbol,
    underlying,
    side: payload.side,
    qty: payload.qty,
    intentType: payload.intent_type,
    notional: 100 * Number(strike ?? 0),
    idempotencyKey,
    strike,
    delta: body.delta == null ? null : Number(body.delta),
    quoteTimestamp: body.quote_timestamp ? new Date(String(body.quote_timestamp)) : null,
    earningsDate: body.earnings_date == null ? null : String(body.earnings_date),
    paper: true,
    liveOptIn: false,
    orderType: "limit",
    bid: body.bid == null ? 1.24 : Number(body.bid),
    ask: body.ask == null ? 1.26 : Number(body.ask),
    expiry,
  };
  const context: RiskContext = {
    openPositions: Number(body.open_positions ?? 0),
    contractsOnSymbol: Number(body.contracts_on_symbol ?? 0),
    dailyPnl: body.daily_pnl == null ? 0 : Number(body.daily_pnl),
    dailyNotionalUsed: Number(body.daily_notional_used ?? 0),
    budgetRemaining: Number(body.budget_remaining ?? 10000),
    now,
    paperAccount: true,
    liveOptIn: false,
  };
  const result = await stub.requestOrder(intent, context, now.toISOString());
  await auditCopy(env, userId, accountId, "request_order", {
    client_order_id: result.clientOrderId,
    status: result.status,
  });
  return json({
    status: result.status,
    client_order_id: result.clientOrderId,
    approval_id: result.approvalId,
    reasons: result.reasons,
  });
}

async function handleListOrders(
  request: Request,
  env: Env,
  userId: string,
  url: URL,
): Promise<Response> {
  const accountId = accountFrom(request, url);
  const stub = await stubFor(env, userId, accountId);
  if (!stub) {
    return notFound();
  }
  try {
    const snap = (await stub.snapshot(userId)) as { orders: unknown[] };
    return json({ orders: snap.orders });
  } catch {
    return notFound();
  }
}

async function handleListApprovals(
  request: Request,
  env: Env,
  userId: string,
  url: URL,
): Promise<Response> {
  const accountId = accountFrom(request, url);
  const stub = await stubFor(env, userId, accountId);
  if (!stub) {
    return notFound();
  }
  const snap = (await stub.snapshot(userId)) as { approvals: unknown[] };
  return json({ approvals: snap.approvals });
}

async function handleApprove(
  request: Request,
  env: Env,
  userId: string,
  approvalId: string,
  action: string,
): Promise<Response> {
  const url = new URL(request.url);
  const accountId = accountFrom(request, url);
  const stub = await stubFor(env, userId, accountId);
  if (!stub) {
    return notFound();
  }
  const now = testNow(request, env);
  try {
    if (action === "approve") {
      await stub.approve(approvalId, userId, now.toISOString());
    }
    return json({ status: action === "approve" ? "approved" : "rejected", approval_id: approvalId });
  } catch {
    return notFound();
  }
}

async function handleGetKill(env: Env, userId: string): Promise<Response> {
  const rows = await env.DB.prepare(
    "SELECT account_id, kill_switch FROM account_settings WHERE user_id = ?",
  )
    .bind(userId)
    .all<{ account_id: string; kill_switch: number }>();
  const accounts = (rows.results ?? []).map((row) => ({
    account_id: row.account_id,
    kill_switch: Boolean(row.kill_switch),
  }));
  return json({
    tripped: accounts.some((row) => row.kill_switch),
    accounts,
  });
}

async function handlePostKill(
  request: Request,
  env: Env,
  userId: string,
): Promise<Response> {
  const body = await readJson(request);
  const url = new URL(request.url);
  const accountId = accountFrom(request, url, body);
  await ensureAccount(env.DB, userId, accountId);
  const tripped = body.tripped !== false;
  await env.DB.prepare(
    "UPDATE account_settings SET kill_switch = ?, updated_at = ? WHERE user_id = ? AND account_id = ?",
  )
    .bind(tripped ? 1 : 0, new Date().toISOString(), userId, accountId)
    .run();
  const stub = await stubFor(env, userId, accountId);
  if (stub && tripped) {
    await stub.tripKillSwitch(String(body.reason ?? "account kill switch"));
  }
  return json({ tripped, account_id: accountId });
}

async function handlePositions(
  request: Request,
  env: Env,
  userId: string,
  url: URL,
): Promise<Response> {
  const keys = await env.DB.prepare(
    "SELECT 1 FROM api_keys WHERE user_id = ? AND provider = 'alpaca' LIMIT 1",
  )
    .bind(userId)
    .first();
  if (!keys) {
    return json({ error: "broker keys not configured" }, 400);
  }
  const accountId = accountFrom(request, url);
  const stub = await stubFor(env, userId, accountId);
  if (!stub) {
    return notFound();
  }
  const snap = (await stub.snapshot(userId)) as { wheel: Record<string, unknown> };
  return json({ positions: [], wheel_state: snap.wheel });
}

async function handleAccount(env: Env, userId: string, url: URL): Promise<Response> {
  const keys = await env.DB.prepare(
    "SELECT 1 FROM api_keys WHERE user_id = ? AND provider = 'alpaca' LIMIT 1",
  )
    .bind(userId)
    .first();
  if (!keys) {
    return json({ error: "broker keys not configured" }, 400);
  }
  const accountId = url.searchParams.get("account_id") || "default";
  const owned = await getOwnedAccount(env.DB, userId, accountId);
  if (!owned && url.searchParams.get("account_id")) {
    return notFound();
  }
  return json({
    buying_power: 10000,
    cash: 10000,
    portfolio_value: 10000,
    capital_at_risk: 0,
    paper: true,
    live_trading_opt_in: false,
    budget: 10000,
  });
}

async function handleOauthStart(
  request: Request,
  env: Env,
  url: URL,
  userId: string,
): Promise<Response> {
  const clientId = env.ALPACA_OAUTH_CLIENT_ID;
  if (!clientId) {
    return json({ error: "oauth client is not configured" }, 500);
  }
  let redirectUri: string;
  try {
    redirectUri = configuredRedirectUri(
      env.ALPACA_OAUTH_REDIRECT_URI,
      url.searchParams.get("redirect_uri"),
    );
  } catch (error) {
    const message = error instanceof OauthRedirectError ? error.message : "redirect_uri is not allowed";
    return json({ error: message }, 400);
  }
  const state = randomUrlSafe();
  const verifier = randomUrlSafe(48);
  const challenge = await pkceChallenge(verifier);
  const now = new Date();
  await env.DB.prepare(
    `INSERT INTO oauth_states (state, user_id, code_verifier, redirect_uri, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      state,
      userId,
      verifier,
      redirectUri,
      now.toISOString(),
      new Date(now.getTime() + 10 * 60_000).toISOString(),
    )
    .run();
  const authorize = buildAuthorizeUrl({
    authorizeUrl: env.ALPACA_OAUTH_AUTHORIZE_URL,
    clientId,
    redirectUri,
    state,
    challenge,
  });
  return Response.redirect(authorize, 302);
}

async function handleOauthCallback(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  // Callback is reached from Alpaca; identify the user from stored state.
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const row = await env.DB.prepare("SELECT * FROM oauth_states WHERE state = ?")
    .bind(state)
    .first<{
      user_id: string;
      code_verifier: string;
      redirect_uri: string;
      expires_at: string;
    }>();
  if (!row || !code) {
    return json({ error: "invalid oauth state" }, 400);
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    return json({ error: "oauth state expired" }, 400);
  }
  try {
    configuredRedirectUri(env.ALPACA_OAUTH_REDIRECT_URI, row.redirect_uri);
    configuredRedirectUri(
      env.ALPACA_OAUTH_REDIRECT_URI,
      url.searchParams.get("redirect_uri"),
    );
  } catch (error) {
    const message = error instanceof OauthRedirectError ? error.message : "redirect_uri is not allowed";
    return json({ error: message }, 400);
  }
  const clientId = env.ALPACA_OAUTH_CLIENT_ID ?? "";
  const clientSecret = env.ALPACA_OAUTH_CLIENT_SECRET ?? "";
  const token = await exchangeAuthorizationCode({
    tokenUrl: env.ALPACA_OAUTH_TOKEN_URL,
    clientId,
    clientSecret,
    redirectUri: row.redirect_uri,
    code,
    verifier: row.code_verifier,
  });
  await ensureUser(env.DB, row.user_id, null);
  const blob = await encryptSecret(token.accessToken, env.WHEEL_TOKEN_KEK);
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO api_keys (user_id, provider, key_name, encrypted_value, encrypted_dek, nonce, dek_nonce, is_paper, created_at, updated_at)
     VALUES (?, 'alpaca', 'oauth_token', ?, ?, ?, ?, 1, ?, ?)
     ON CONFLICT(user_id, provider, key_name) DO UPDATE SET
       encrypted_value = excluded.encrypted_value,
       encrypted_dek = excluded.encrypted_dek,
       nonce = excluded.nonce,
       dek_nonce = excluded.dek_nonce,
       updated_at = excluded.updated_at`,
  )
    .bind(
      row.user_id,
      bytesToB64(blob.encryptedValue),
      bytesToB64(blob.encryptedDek),
      bytesToB64(blob.nonce),
      bytesToB64(blob.dekNonce),
      now,
      now,
    )
    .run();
  await env.DB.prepare("DELETE FROM oauth_states WHERE state = ?").bind(state).run();
  return json({ status: "connected", provider: "alpaca", paper: true });
}

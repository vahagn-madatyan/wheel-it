import { authenticateRequest } from "./auth/access";
import { assertNotLiveUrl } from "./broker/endpoints";
import { decryptSecret, encryptSecret, bytesToB64, b64ToBytes } from "./crypto/envelope";
import {
  ensureAccount,
  ensureUser,
  getOwnedAccount,
  listOwnedAccounts,
  tradingAccountId,
} from "./db/users";
import { assertPaperOnlyBoot } from "./paperOnly";
import { rejectClientAuthoredFields } from "./proposals";
import { loadAlpacaCalendar } from "./calendar/market";
import { installLocalCalendar } from "./calendar/local";
import { rejectCrossOriginMutation } from "./http/origin";
import { confirmAccountBudget } from "./db/users";
import { CompositeScreenMarket, FakeScreenMarket } from "./screener/market";
import { MassiveStockSource } from "./screener/massive";
import { AlpacaOptionsSource } from "./screener/alpaca-options";
import { FinnhubEarningsSource } from "./screener/finnhub";
import { D1MarketCache, D1MassiveRateLimiter } from "./screener/sources";
import { PaperVerifyError, verifyAlpacaPaperKeys } from "./keys/verify";
import { runCallScreen, runPutScreen, ScreenDataMissing } from "./screener/run";
import { DEFAULT_RISK_CONFIG } from "./risk/config";
import {
  buildAuthorizeUrl,
  configuredRedirectUri,
  exchangeAuthorizationCode,
  pkceChallenge,
  randomUrlSafe,
} from "./oauth/alpaca";
import { TradingAccount } from "./durable/TradingAccount";
import {
  currentRequestId,
  errorResponse,
  newRequestId,
  publicReasons,
  responseForCaughtError,
  runWithRequestId,
} from "./http/errors";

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
  return errorResponse("not_found", "not found", 404);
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
    const requestId = newRequestId();
    return runWithRequestId(requestId, () => handleFetch(request, env));
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    assertPaperOnlyBoot(env);
    await refreshCalendar(env);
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
      const nowIso = await stub.currentTimeIso();
      await stub.submitApprovedOrders(nowIso);
      await stub.reconcile(nowIso);
    }
  },
} satisfies ExportedHandler<Env>;

async function handleFetch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  try {
    if (env.ENVIRONMENT === "test" && request.headers.get("X-Wheel-Test-Throw") === "1") {
      throw new Error("unexpected boom: SUPERSECRET stack detail");
    }
    try {
      assertNotLiveUrl(env.ALPACA_TRADING_BASE_URL);
    } catch (error) {
      return responseForCaughtError(error);
    }
    try {
      assertPaperOnlyBoot(env);
    } catch (error) {
      return responseForCaughtError(error);
    }

    const originBlock = rejectCrossOriginMutation(
      request,
      env.WHEEL_PUBLIC_ORIGIN,
    );
    if (originBlock) {
      return originBlock;
    }

    if (url.pathname === "/api/health") {
      return json({ status: "ok" });
    }

    if (url.pathname === "/api/alpaca/oauth/callback" && request.method === "GET") {
      return await handleOauthCallback(request, env, url);
    }

    let user;
    try {
      user = await authenticateRequest(request, env);
    } catch (error) {
      return responseForCaughtError(error);
    }
    await ensureUser(env.DB, user.userId, user.email);

    await refreshCalendar(env);
    return await route(request, env, url, user.userId);
  } catch (error) {
    return responseForCaughtError(error);
  }
}

async function route(
  request: Request,
  env: Env,
  url: URL,
  userId: string,
): Promise<Response> {
  if (url.pathname === "/api/me" && request.method === "GET") {
    return handleMe(env, userId);
  }
  if (url.pathname === "/api/features" && request.method === "GET") {
    return json({
      alpaca_oauth: env.WHEEL_ALPACA_OAUTH_ENABLED === "1",
      paper_only: true,
      dev_user_switch: env.ENVIRONMENT === "local" || env.ENVIRONMENT === "test",
      free_plan_unavailable: [
        "P/E",
        "ROE",
        "margins",
        "dividend",
        "beta",
        "D/E",
        "sales growth",
      ],
    });
  }

  if (url.pathname === "/api/alpaca/oauth/start" && request.method === "GET") {
    if (env.WHEEL_ALPACA_OAUTH_ENABLED !== "1") {
      return errorResponse("oauth_not_configured", "oauth client is not configured", 500);
    }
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
  if (url.pathname === "/api/screen/calls" && request.method === "POST") {
    return handleScreen(request, env, userId, "call_screen");
  }
  const runMatch = /^\/api\/screen\/runs\/([^/]+)$/.exec(url.pathname);
  if (runMatch && request.method === "GET") {
    return handleGetRun(env, userId, runMatch[1]!);
  }

  if (url.pathname === "/api/orders" && request.method === "POST") {
    return errorResponse("invalid_request", "client cannot author order intents", 400);
  }
  if (url.pathname === "/api/proposals" && request.method === "GET") {
    return handleListProposals(request, env, userId, url);
  }
  if (url.pathname === "/api/proposals" && request.method === "POST") {
    return handleCreateProposal(request, env, userId);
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
  if (url.pathname === "/api/account/budget" && request.method === "GET") {
    return handleGetBudget(env, userId, url);
  }
  if (url.pathname === "/api/account/budget" && request.method === "POST") {
    return handlePostBudget(request, env, userId);
  }
  if (url.pathname === "/api/risk-limits" && request.method === "GET") {
    return json({
      paper_only: true,
      max_contracts_per_symbol: DEFAULT_RISK_CONFIG.maxContractsPerSymbol,
      max_open_positions: DEFAULT_RISK_CONFIG.maxOpenPositions,
      max_position_notional: DEFAULT_RISK_CONFIG.maxPositionNotional,
      max_daily_notional: DEFAULT_RISK_CONFIG.maxDailyNotional,
      put_delta_min: DEFAULT_RISK_CONFIG.putDeltaMin,
      put_delta_max: DEFAULT_RISK_CONFIG.putDeltaMax,
      call_delta_min: DEFAULT_RISK_CONFIG.callDeltaMin,
      call_delta_max: DEFAULT_RISK_CONFIG.callDeltaMax,
      approval_ttl_seconds: DEFAULT_RISK_CONFIG.approvalTtlSeconds,
      quote_max_age_seconds: DEFAULT_RISK_CONFIG.quoteMaxAgeSeconds,
    });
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
    return errorResponse("invalid_request", "invalid provider", 422);
  }
  const body = await readJson(request);
  const keyName = String(body.key_name ?? "");
  const keyValue = String(body.key_value ?? "");
  const isPaper = body.is_paper !== false;
  if (!VALID_KEY_NAMES[provider]?.has(keyName)) {
    return errorResponse("invalid_request", "invalid key_name", 422);
  }
  if (provider === "alpaca" && !isPaper) {
    return errorResponse("forbidden", "live trading requires explicit per-account opt-in", 403);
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
    .all<{ provider: string; key_name: string; is_paper: number }>();
  const providers = (rows.results ?? []).map((row) => ({
    ...row,
    masked: "••••••••",
  }));
  return json({ providers });
}

async function handleDeleteKey(
  env: Env,
  userId: string,
  provider: string,
): Promise<Response> {
  if (!VALID_PROVIDERS.has(provider)) {
    return errorResponse("invalid_request", "invalid provider", 422);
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
    return errorResponse("invalid_request", "invalid provider", 422);
  }
  const rows = await env.DB.prepare(
    "SELECT key_name, encrypted_value, encrypted_dek, nonce, dek_nonce FROM api_keys WHERE user_id = ? AND provider = ?",
  )
    .bind(userId, provider)
    .all<{
      key_name: string;
      encrypted_value: string;
      encrypted_dek: string;
      nonce: string;
      dek_nonce: string;
    }>();
  const stored = rows.results ?? [];
  if (stored.length === 0) {
    return json({ valid: false, error: "no keys stored", code: "not_found", request_id: currentRequestId() });
  }
  try {
    const decrypted: Record<string, string> = {};
    for (const row of stored) {
      decrypted[row.key_name] = await decryptSecret(
        {
          encryptedValue: b64ToBytes(row.encrypted_value),
          encryptedDek: b64ToBytes(row.encrypted_dek),
          nonce: b64ToBytes(row.nonce),
          dekNonce: b64ToBytes(row.dek_nonce),
        },
        env.WHEEL_TOKEN_KEK,
      );
    }
    if (provider === "alpaca") {
      const result = await verifyAlpacaPaperKeys({
        apiKey: decrypted.api_key ?? "",
        secretKey: decrypted.secret_key ?? "",
        tradingBaseUrl: env.ALPACA_TRADING_BASE_URL,
      });
      if (!result.valid) {
        return json({
          valid: false,
          error: "invalid credentials",
          code: "invalid_credentials",
          request_id: currentRequestId(),
        });
      }
    }
    return json({ valid: true, error: null });
  } catch (error) {
    if (error instanceof PaperVerifyError) {
      return errorResponse("fail_closed", error.message, error.status);
    }
    return json({
      valid: false,
      error: "invalid credentials",
      code: "invalid_credentials",
      request_id: currentRequestId(),
    });
  }
}

async function accountBudget(
  env: Env,
  userId: string,
  requestedAccountId?: string | null,
): Promise<number> {
  const accountId = await resolveAccountId(env, userId, requestedAccountId);
  if (!accountId) {
    throw new Error("account_id is required; fail closed");
  }
  const owned = await getOwnedAccount(env.DB, userId, accountId);
  if (!owned || owned.budget == null) {
    throw new Error("account budget unavailable; fail closed");
  }
  if (Number(owned.budget_confirmed) !== 1) {
    throw new Error("account budget unconfirmed; fail closed");
  }
  return Number(owned.budget);
}

async function handleScreen(
  request: Request,
  env: Env,
  userId: string,
  runType: string,
): Promise<Response> {
  const body = await readJson(request);
  const requestedAccount =
    (body.account_id as string | undefined) ||
    new URL(request.url).searchParams.get("account_id");
  const budget = await accountBudget(env, userId, requestedAccount);
  const params: Record<string, unknown> = { ...body };
  if (runType === "put_screen") {
    const requested = Number(body.buying_power ?? budget);
    params.buying_power = Math.min(
      Number.isFinite(requested) ? requested : budget,
      budget,
    );
  }
  if (runType === "call_screen") {
    delete params.cost_basis;
    const symbol = String(body.symbol ?? "").toUpperCase();
    const accountId = await resolveAccountId(env, userId, requestedAccount);
    if (!accountId) {
      return errorResponse("fail_closed", "account_id is required; fail closed", 409);
    }
    const stub = await stubFor(env, userId, accountId);
    if (!stub) {
      return notFound();
    }
    if (env.ENVIRONMENT === "test") {
      const holdShares = request.headers.get("X-Wheel-Test-Hold-Shares");
      const cost = request.headers.get("X-Wheel-Test-Cost-Basis");
      await stub.configureTestSources({
        ...(holdShares ? { holdShares } : {}),
        ...(cost ? { shareCostBasis: Number(cost) } : {}),
      });
    }
    try {
      params.cost_basis = await stub.heldShareCostBasis(symbol);
      params.symbol = symbol;
    } catch (error) {
      return responseForCaughtError(error);
    }
  }
  const runId = crypto.randomUUID();
  const now = new Date();
  let results: unknown;
  try {
    const market = await screenMarket(env, userId, now);
    if (runType === "put_screen") {
      const symbols = Array.isArray(body.symbols)
        ? (body.symbols as unknown[]).map((item) => String(item))
        : [];
      if (symbols.length === 0) {
        return errorResponse("invalid_request", "symbols are required", 422);
      }
      results = await runPutScreen({
        symbols,
        preset: String(body.preset ?? "moderate"),
        buyingPower: Number(params.buying_power ?? budget),
        market,
        now,
      });
    } else {
      results = await runCallScreen({
        symbol: String(params.symbol ?? ""),
        costBasis: Number(params.cost_basis),
        market,
        now,
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "screening failed; fail closed";
    const runFailedAt = now.toISOString();
    await env.DB.prepare(
      `INSERT INTO screening_runs (id, user_id, run_type, status, params, error, created_at, completed_at)
       VALUES (?, ?, ?, 'failed', ?, ?, ?, ?)`,
    )
      .bind(runId, userId, runType, JSON.stringify(params), message, runFailedAt, runFailedAt)
      .run();
    if (error instanceof ScreenDataMissing) {
      return errorResponse("fail_closed", message, 409);
    }
    return responseForCaughtError(error);
  }
  const completedAt = now.toISOString();
  await env.DB.prepare(
    `INSERT INTO screening_runs (id, user_id, run_type, status, params, created_at, completed_at)
     VALUES (?, ?, ?, 'completed', ?, ?, ?)`,
  )
    .bind(runId, userId, runType, JSON.stringify(params), completedAt, completedAt)
    .run();
  await env.DB.prepare("INSERT INTO screening_results (run_id, data) VALUES (?, ?)")
    .bind(runId, JSON.stringify({ symbols: body.symbols ?? [], params, results }))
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
  const stored = await env.DB.prepare(
    "SELECT data FROM screening_results WHERE run_id = ? ORDER BY id DESC LIMIT 1",
  )
    .bind(runId)
    .first<{ data: string }>();
  let results: unknown = null;
  if (stored?.data) {
    try {
      const parsed = JSON.parse(stored.data) as { results?: unknown };
      results = parsed.results ?? parsed;
    } catch {
      results = null;
    }
  }
  return json({ ...row, results });
}

async function refreshCalendar(env: Env): Promise<void> {
  if (env.ENVIRONMENT === "test") {
    return;
  }
  if (env.ENVIRONMENT === "local") {
    installLocalCalendar();
    return;
  }
  const headers: Record<string, string> = {};
  if (env.ALPACA_CALENDAR_KEY_ID && env.ALPACA_CALENDAR_SECRET) {
    headers["APCA-API-KEY-ID"] = env.ALPACA_CALENDAR_KEY_ID;
    headers["APCA-API-SECRET-KEY"] = env.ALPACA_CALENDAR_SECRET;
  }
  await loadAlpacaCalendar({
    baseUrl: env.ALPACA_TRADING_BASE_URL,
    headers,
  });
}

async function resolveAccountId(
  env: Env,
  userId: string,
  requested?: string | null,
): Promise<string | null> {
  const owned = await listOwnedAccounts(env.DB, userId);
  if (requested) {
    return owned.some((row) => row.account_id === requested) ? requested : null;
  }
  if (owned.length === 1) {
    return owned[0]!.account_id;
  }
  if (owned.length === 0) {
    // Stable id so concurrent first requests (dashboard + settings) share one row.
    const accountId = `default:${userId}`;
    await ensureAccount(env.DB, userId, accountId, {
      confirmed: env.ENVIRONMENT === "test",
    });
    if (env.ENVIRONMENT === "local") {
      await seedLocalKeys(env, userId);
    }
    const created = await listOwnedAccounts(env.DB, userId);
    if (created.length === 1) {
      return created[0]!.account_id;
    }
    return created.some((row) => row.account_id === accountId) ? accountId : null;
  }
  return null;
}

async function stubFor(env: Env, userId: string, accountId: string) {
  const owned = await getOwnedAccount(env.DB, userId, accountId);
  if (!owned || owned.budget == null || !Number.isFinite(Number(owned.budget))) {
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
    budget: Number(owned.budget),
  });
  return stub;
}

async function handleListProposals(
  request: Request,
  env: Env,
  userId: string,
  url: URL,
): Promise<Response> {
  const accountId = await resolveAccountId(
    env,
    userId,
    url.searchParams.get("account_id"),
  );
  if (!accountId) {
    return notFound();
  }
  const stub = await stubFor(env, userId, accountId);
  if (!stub) {
    return notFound();
  }
  const proposals = await stub.listProposals();
  return json({ proposals });
}

async function handleCreateProposal(
  request: Request,
  env: Env,
  userId: string,
): Promise<Response> {
  const body = await readJson(request);
  try {
    rejectClientAuthoredFields(body);
  } catch (error) {
    return responseForCaughtError(error);
  }
  const requestedAccount =
    (body.account_id as string | undefined) ||
    new URL(request.url).searchParams.get("account_id");
  const accountId = await resolveAccountId(env, userId, requestedAccount);
  if (!accountId) {
    return notFound();
  }
  try {
    await accountBudget(env, userId, accountId);
  } catch (error) {
    return responseForCaughtError(error);
  }
  const stub = await stubFor(env, userId, accountId);
  if (!stub) {
    return notFound();
  }
  if (env.ENVIRONMENT === "test") {
    const missing = request.headers.get("X-Wheel-Test-Missing-Source");
    const hold = request.headers.get("X-Wheel-Test-Hold");
    const holdShares = request.headers.get("X-Wheel-Test-Hold-Shares");
    const cost = request.headers.get("X-Wheel-Test-Cost-Basis");
    const bid = request.headers.get("X-Wheel-Test-Quote-Bid");
    const ask = request.headers.get("X-Wheel-Test-Quote-Ask");
    await stub.configureTestSources({
      missingQuote: missing === "quote",
      staleQuote: missing === "stale-quote",
      missingAccount: missing === "account",
      missingEarnings: missing === "earnings",
      ...(hold ? { holdSymbol: hold } : {}),
      ...(holdShares ? { holdShares } : {}),
      ...(cost ? { shareCostBasis: Number(cost) } : {}),
      ...(bid && ask ? { quoteBid: Number(bid), quoteAsk: Number(ask) } : {}),
      failOpenOrders: request.headers.get("X-Wheel-Test-Fail-Open-Orders") === "1",
      failStatusLookup: request.headers.get("X-Wheel-Test-Fail-Status") === "1",
      fillOrders: request.headers.get("X-Wheel-Test-Fill-Orders") === "1",
      ...(request.headers.get("X-Wheel-Test-Omit-Filled-At") === "1"
        ? { fillFilledAt: null }
        : request.headers.get("X-Wheel-Test-Filled-At")
          ? { fillFilledAt: request.headers.get("X-Wheel-Test-Filled-At") }
          : {}),
      ...(request.headers.get("X-Wheel-Test-Close-Symbol")
        ? { closeSymbol: request.headers.get("X-Wheel-Test-Close-Symbol")! }
        : {}),
      openOrdersDelayMs: Number(request.headers.get("X-Wheel-Test-Slow-Open-Orders") ?? 0),
    });
  }
  const now = testNow(request, env);
  if (env.ENVIRONMENT === "test" || env.ENVIRONMENT === "local") {
    await stub.rememberTestNow(now.toISOString());
  }
  try {
    const result = await stub.proposeAndQueue({
      userId,
      accountId,
      underlying: String(body.underlying ?? ""),
      choice: String(body.choice ?? ""),
      nowIso: now.toISOString(),
    });
    await auditCopy(env, userId, accountId, "proposal", {
      client_order_id: result.clientOrderId,
      status: result.status,
    });
    return json({
      status: result.status,
      client_order_id: result.clientOrderId,
      approval_id: result.approvalId,
      proposal_id: result.approvalId,
      reasons: publicReasons(result.reasons),
      limit_price: result.limitPrice ?? null,
    });
  } catch (error) {
    return responseForCaughtError(error);
  }
}

async function handleListOrders(
  request: Request,
  env: Env,
  userId: string,
  url: URL,
): Promise<Response> {
  const accountId = await resolveAccountId(
    env,
    userId,
    url.searchParams.get("account_id"),
  );
  if (!accountId) {
    return notFound();
  }
  const stub = await stubFor(env, userId, accountId);
  if (!stub) {
    return notFound();
  }
  try {
    const snap = (await stub.snapshot(userId)) as { orders: unknown[] };
    return json({ orders: snap.orders });
  } catch (error) {
    return responseForCaughtError(error);
  }
}

async function handleListApprovals(
  request: Request,
  env: Env,
  userId: string,
  url: URL,
): Promise<Response> {
  const accountId = await resolveAccountId(
    env,
    userId,
    url.searchParams.get("account_id"),
  );
  if (!accountId) {
    return notFound();
  }
  const stub = await stubFor(env, userId, accountId);
  if (!stub) {
    return notFound();
  }
  const snap = (await stub.snapshot(userId)) as {
    approvals: Array<Record<string, unknown>>;
  };
  const approvals = snap.approvals.map((row) => ({
    ...row,
    approval_id: row.approvalId ?? row.approval_id,
    client_order_id: row.clientOrderId ?? row.client_order_id,
    expires_at: row.expiresAtIso ?? row.expiresAt ?? row.expires_at,
    intent_type: row.intentType ?? row.intent_type,
    limit_price: row.limitPrice ?? row.limit_price,
    symbol: row.symbol ?? null,
  }));
  return json({ approvals });
}

async function handleApprove(
  request: Request,
  env: Env,
  userId: string,
  approvalId: string,
  action: string,
): Promise<Response> {
  const url = new URL(request.url);
  const accountId = await resolveAccountId(
    env,
    userId,
    url.searchParams.get("account_id"),
  );
  if (!accountId) {
    return notFound();
  }
  try {
    await accountBudget(env, userId, accountId);
  } catch (error) {
    return responseForCaughtError(error);
  }
  const stub = await stubFor(env, userId, accountId);
  if (!stub) {
    return notFound();
  }
  const now = testNow(request, env);
  if (env.ENVIRONMENT === "test" || env.ENVIRONMENT === "local") {
    await stub.rememberTestNow(now.toISOString());
  }
  if (env.ENVIRONMENT === "test") {
    const missing = request.headers.get("X-Wheel-Test-Missing-Source");
    const bid = request.headers.get("X-Wheel-Test-Quote-Bid");
    const ask = request.headers.get("X-Wheel-Test-Quote-Ask");
    await stub.configureTestSources({
      missingQuote: missing === "quote",
      staleQuote: missing === "stale-quote",
      missingAccount: missing === "account",
      missingEarnings: missing === "earnings",
      ...(bid && ask ? { quoteBid: Number(bid), quoteAsk: Number(ask) } : {}),
      failOpenOrders: request.headers.get("X-Wheel-Test-Fail-Open-Orders") === "1",
      failStatusLookup: request.headers.get("X-Wheel-Test-Fail-Status") === "1",
      openOrdersDelayMs: Number(request.headers.get("X-Wheel-Test-Slow-Open-Orders") ?? 0),
    });
  }
  try {
    if (action === "reject") {
      await stub.reject(approvalId, userId, now.toISOString());
      return json({ status: "rejected", approval_id: approvalId });
    }
    try {
      await stub.approve(approvalId, userId, now.toISOString());
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message !== "approval is approved") {
        throw error;
      }
    }
    const defer =
      env.ENVIRONMENT === "test" &&
      request.headers.get("X-Wheel-Test-Defer-Submit") === "1";
    if (defer) {
      return json({ status: "approved", approval_id: approvalId });
    }
    const submitted = await stub.submitApproved({
      userId,
      approvalId,
      nowIso: now.toISOString(),
    });
    if (submitted.status === "rejected") {
      const reasons = publicReasons(submitted.reasons) ?? [];
      const message =
        reasons.join("; ") ||
        "submit refused because another order on this underlying is still open";
      const requestId = currentRequestId();
      return new Response(
        JSON.stringify({
          code: "fail_closed",
          error: message,
          request_id: requestId,
          status: "rejected",
          approval_id: approvalId,
          reasons,
        }),
        {
          status: 409,
          headers: {
            "Content-Type": "application/json",
            "X-Request-Id": requestId,
          },
        },
      );
    }
    return json({
      status: submitted.status,
      approval_id: approvalId,
      client_order_id: submitted.clientOrderId,
      reasons: publicReasons(submitted.reasons),
      limit_price: submitted.brokerOrder?.limitPrice ?? null,
    });
  } catch (error) {
    return responseForCaughtError(error);
  }
}

async function handleGetKill(env: Env, userId: string): Promise<Response> {
  const owned = await listOwnedAccounts(env.DB, userId);
  const accounts = [];
  for (const row of owned) {
    const stub = await stubFor(env, userId, row.account_id);
    const state = stub
      ? await stub.killSwitchState()
      : { tripped: false, reason: null };
    accounts.push({
      account_id: row.account_id,
      kill_switch: Boolean(state.tripped),
      reason: state.reason ?? null,
    });
  }
  const global = await env.DB.prepare(
    "SELECT tripped, reason FROM global_kill_switch WHERE id = 1",
  ).first<{ tripped: number; reason: string | null }>();
  const globalTripped = Boolean(global && Number(global.tripped) === 1);
  return json({
    tripped: globalTripped || accounts.some((row) => row.kill_switch),
    global: { tripped: globalTripped, reason: global?.reason ?? null },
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
  const requested =
    (body.account_id as string | undefined) || url.searchParams.get("account_id");
  const accountId = await resolveAccountId(env, userId, requested);
  if (!accountId) {
    return notFound();
  }
  const stub = await stubFor(env, userId, accountId);
  if (!stub) {
    return notFound();
  }
  const tripped = body.tripped !== false;
  if (tripped) {
    const result = await stub.tripKillSwitch(String(body.reason ?? "account kill switch"));
    return json({
      tripped,
      account_id: accountId,
      canceled: result.canceled,
      cancel_errors: result.cancelErrors,
    });
  }
  await stub.clearKillSwitch();
  return json({ tripped, account_id: accountId });
}

async function handlePositions(
  request: Request,
  env: Env,
  userId: string,
  url: URL,
): Promise<Response> {
  if (env.ENVIRONMENT !== "local" && env.ENVIRONMENT !== "test") {
    const keys = await env.DB.prepare(
      "SELECT 1 FROM api_keys WHERE user_id = ? AND provider = 'alpaca' LIMIT 1",
    )
      .bind(userId)
      .first();
    if (!keys) {
      return errorResponse("fail_closed", "broker keys not configured", 400);
    }
  }
  const accountId = await resolveAccountId(
    env,
    userId,
    url.searchParams.get("account_id"),
  );
  if (!accountId) {
    return notFound();
  }
  const stub = await stubFor(env, userId, accountId);
  if (!stub) {
    return notFound();
  }
  const snap = (await stub.snapshot(userId)) as {
    wheel: Record<string, unknown>;
    positions: unknown[];
  };
  return json({ positions: snap.positions, wheel_state: snap.wheel });
}

async function handleAccount(env: Env, userId: string, url: URL): Promise<Response> {
  if (env.ENVIRONMENT !== "local" && env.ENVIRONMENT !== "test") {
    const keys = await env.DB.prepare(
      "SELECT 1 FROM api_keys WHERE user_id = ? AND provider = 'alpaca' LIMIT 1",
    )
      .bind(userId)
      .first();
    if (!keys) {
      return errorResponse("fail_closed", "broker keys not configured", 400);
    }
  }
  const accountId = await resolveAccountId(
    env,
    userId,
    url.searchParams.get("account_id"),
  );
  if (!accountId) {
    return notFound();
  }
  const stub = await stubFor(env, userId, accountId);
  if (!stub) {
    return notFound();
  }
  if (env.ENVIRONMENT === "test") {
    const buyingPower = url.searchParams.get("test_buying_power");
    if (buyingPower) {
      await stub.configureTestSources({
        accountBuyingPower: Number(buyingPower),
        accountCash: Number(buyingPower),
        accountEquity: Number(buyingPower),
      });
    }
  }
  try {
    const snap = await stub.accountSnapshot();
    if (
      snap.buyingPower == null ||
      snap.cash == null ||
      snap.equity == null
    ) {
      return errorResponse("fail_closed", "account unavailable", 409);
    }
    const owned = await getOwnedAccount(env.DB, userId, accountId);
    return json({
      available: true,
      buying_power: snap.buyingPower,
      cash: snap.cash,
      portfolio_value: snap.equity,
      capital_at_risk: snap.capitalAtRisk,
      paper: true,
      live_trading_opt_in: false,
      budget: Number(owned?.budget_confirmed) === 1 ? snap.budget : null,
      budget_confirmed: Number(owned?.budget_confirmed) === 1,
    });
  } catch (error) {
    return responseForCaughtError(error);
  }
}

async function handleOauthStart(
  request: Request,
  env: Env,
  url: URL,
  userId: string,
): Promise<Response> {
  if (env.WHEEL_ALPACA_OAUTH_ENABLED !== "1") {
    return errorResponse("oauth_not_configured", "oauth client is not configured", 500);
  }
  const clientId = env.ALPACA_OAUTH_CLIENT_ID;
  if (!clientId) {
    return errorResponse("oauth_not_configured", "oauth client is not configured", 500);
  }
  let redirectUri: string;
  try {
    redirectUri = configuredRedirectUri(
      env.ALPACA_OAUTH_REDIRECT_URI,
      url.searchParams.get("redirect_uri"),
    );
  } catch (error) {
    return responseForCaughtError(error);
  }
  const state = randomUrlSafe();
  const verifier = randomUrlSafe(48);
  const challenge = await pkceChallenge(verifier);
  const encryptedVerifier = await encryptSecret(verifier, env.WHEEL_TOKEN_KEK);
  const now = new Date();
  await env.DB.prepare(
    `INSERT INTO oauth_states (state, user_id, code_verifier, redirect_uri, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      state,
      userId,
      JSON.stringify({
        encrypted_value: bytesToB64(encryptedVerifier.encryptedValue),
        encrypted_dek: bytesToB64(encryptedVerifier.encryptedDek),
        nonce: bytesToB64(encryptedVerifier.nonce),
        dek_nonce: bytesToB64(encryptedVerifier.dekNonce),
      }),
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
  if (env.WHEEL_ALPACA_OAUTH_ENABLED !== "1") {
    return errorResponse("oauth_not_configured", "oauth client is not configured", 500);
  }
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
    return errorResponse("invalid_request", "invalid oauth state", 400);
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    return errorResponse("invalid_request", "oauth state expired", 400);
  }
  try {
    configuredRedirectUri(env.ALPACA_OAUTH_REDIRECT_URI, row.redirect_uri);
    configuredRedirectUri(
      env.ALPACA_OAUTH_REDIRECT_URI,
      url.searchParams.get("redirect_uri"),
    );
  } catch (error) {
    return responseForCaughtError(error);
  }
  const clientId = env.ALPACA_OAUTH_CLIENT_ID ?? "";
  const clientSecret = env.ALPACA_OAUTH_CLIENT_SECRET ?? "";
  const packed = JSON.parse(row.code_verifier) as {
    encrypted_value: string;
    encrypted_dek: string;
    nonce: string;
    dek_nonce: string;
  };
  const verifier = await decryptSecret(
    {
      encryptedValue: b64ToBytes(packed.encrypted_value),
      encryptedDek: b64ToBytes(packed.encrypted_dek),
      nonce: b64ToBytes(packed.nonce),
      dekNonce: b64ToBytes(packed.dek_nonce),
    },
    env.WHEEL_TOKEN_KEK,
  );
  const token = await exchangeAuthorizationCode({
    tokenUrl: env.ALPACA_OAUTH_TOKEN_URL,
    clientId,
    clientSecret,
    redirectUri: row.redirect_uri,
    code,
    verifier,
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
  const ui = (env.WHEEL_PUBLIC_ORIGIN || new URL(request.url).origin).replace(/\/$/, "");
  return Response.redirect(`${ui}/settings?oauth=connected`, 302);
}

async function handleMe(env: Env, userId: string): Promise<Response> {
  const row = await env.DB.prepare("SELECT id, email FROM users WHERE id = ?")
    .bind(userId)
    .first<{ id: string; email: string | null }>();
  return json({ user_id: userId, email: row?.email ?? null });
}

async function handleGetBudget(env: Env, userId: string, url: URL): Promise<Response> {
  const accountId = await resolveAccountId(env, userId, url.searchParams.get("account_id"));
  if (!accountId) {
    return notFound();
  }
  const owned = await getOwnedAccount(env.DB, userId, accountId);
  if (!owned || Number(owned.budget_confirmed) !== 1) {
    return json({ confirmed: false, suggested_budget: 10000, account_id: accountId });
  }
  return json({
    confirmed: true,
    budget: Number(owned.budget),
    account_id: accountId,
  });
}

async function handlePostBudget(
  request: Request,
  env: Env,
  userId: string,
): Promise<Response> {
  const body = await readJson(request);
  if (body.confirmed !== true) {
    return errorResponse("invalid_request", "budget confirmation is required", 422);
  }
  const budget = Number(body.budget);
  if (!Number.isFinite(budget) || budget <= 0) {
    return errorResponse("invalid_request", "budget must be greater than 0", 422);
  }
  const requested =
    (body.account_id as string | undefined) ||
    new URL(request.url).searchParams.get("account_id");
  const accountId = await resolveAccountId(env, userId, requested);
  if (!accountId) {
    return notFound();
  }
  await confirmAccountBudget(env.DB, userId, accountId, budget);
  const stub = await stubFor(env, userId, accountId);
  if (stub) {
    await stub.ensureAccount({
      userId,
      accountId,
      paper: true,
      liveOptIn: false,
      budget,
    });
  }
  return json({ confirmed: true, budget, account_id: accountId });
}

async function seedLocalKeys(env: Env, userId: string): Promise<void> {
  const existing = await env.DB.prepare(
    "SELECT 1 FROM api_keys WHERE user_id = ? AND provider = 'alpaca' LIMIT 1",
  )
    .bind(userId)
    .first();
  if (existing) {
    return;
  }
  const blob = await encryptSecret("local-paper-key", env.WHEEL_TOKEN_KEK);
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO api_keys (user_id, provider, key_name, encrypted_value, encrypted_dek, nonce, dek_nonce, is_paper, created_at, updated_at)
     VALUES (?, 'alpaca', 'api_key', ?, ?, ?, ?, 1, ?, ?)`,
  )
    .bind(
      userId,
      bytesToB64(blob.encryptedValue),
      bytesToB64(blob.encryptedDek),
      bytesToB64(blob.nonce),
      bytesToB64(blob.dekNonce),
      now,
      now,
    )
    .run();
}

async function decryptStoredKeys(
  env: Env,
  userId: string,
  provider: string,
): Promise<Record<string, string>> {
  const rows = await env.DB.prepare(
    "SELECT key_name, encrypted_value, encrypted_dek, nonce, dek_nonce FROM api_keys WHERE user_id = ? AND provider = ?",
  )
    .bind(userId, provider)
    .all<{
      key_name: string;
      encrypted_value: string;
      encrypted_dek: string;
      nonce: string;
      dek_nonce: string;
    }>();
  const decrypted: Record<string, string> = {};
  for (const row of rows.results ?? []) {
    decrypted[row.key_name] = await decryptSecret(
      {
        encryptedValue: b64ToBytes(row.encrypted_value),
        encryptedDek: b64ToBytes(row.encrypted_dek),
        nonce: b64ToBytes(row.nonce),
        dekNonce: b64ToBytes(row.dek_nonce),
      },
      env.WHEEL_TOKEN_KEK,
    );
  }
  return decrypted;
}

async function screenMarket(env: Env, userId: string, now: Date) {
  if (env.ENVIRONMENT === "test" || env.ENVIRONMENT === "local") {
    return new FakeScreenMarket(() => now);
  }
  const alpaca = await decryptStoredKeys(env, userId, "alpaca");
  const headers: Record<string, string> | null = alpaca.oauth_token
    ? { Authorization: `Bearer ${alpaca.oauth_token}` }
    : alpaca.api_key && alpaca.secret_key
      ? {
          "APCA-API-KEY-ID": alpaca.api_key,
          "APCA-API-SECRET-KEY": alpaca.secret_key,
        }
      : null;
  if (!headers) {
    throw new ScreenDataMissing("broker keys not configured; fail closed");
  }
  const finnhubUser = await decryptStoredKeys(env, userId, "finnhub");
  const cache = new D1MarketCache(env.DB);
  return new CompositeScreenMarket(
    new MassiveStockSource(
      env.MASSIVE_API_KEY,
      cache,
      new D1MassiveRateLimiter(env.DB),
      fetch,
      () => now,
    ),
    new AlpacaOptionsSource(
      env.ALPACA_TRADING_BASE_URL,
      env.ALPACA_DATA_BASE_URL,
      headers,
      cache,
      fetch,
      () => now,
    ),
    new FinnhubEarningsSource(
      env.FINNHUB_API_KEY || finnhubUser.api_key,
      cache,
      fetch,
      () => now,
    ),
  );
}

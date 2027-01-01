import { authenticateRequest, AuthError } from "./auth/access";
import { assertNotLiveUrl } from "./broker/endpoints";
import { decryptSecret, encryptSecret, bytesToB64, b64ToBytes } from "./crypto/envelope";
import { redactText, safeLog } from "./crypto/redact";
import {
  ensureAccount,
  ensureUser,
  getOwnedAccount,
  listOwnedAccounts,
  tradingAccountId,
} from "./db/users";
import { MissingRiskSource } from "./sources";
import { assertPaperOnlyBoot, PaperOnlyBootError } from "./paperOnly";
import { ProposalError, rejectClientAuthoredFields } from "./proposals";
import { loadAlpacaCalendar } from "./calendar/market";
import {
  buildAuthorizeUrl,
  configuredRedirectUri,
  exchangeAuthorizationCode,
  OauthRedirectError,
  pkceChallenge,
  randomUrlSafe,
} from "./oauth/alpaca";
import { TradingAccount } from "./durable/TradingAccount";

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
    try {
      assertPaperOnlyBoot(env);
    } catch (error) {
      return json(
        { error: error instanceof Error ? error.message : "refusing to boot" },
        503,
      );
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
      await refreshCalendar(env);
      return await route(request, env, url, user.userId);
    } catch (error) {
      if (error instanceof ProposalError) {
        return json({ error: error.message }, error.status);
      }
      if (
        error instanceof MissingRiskSource ||
        (error instanceof Error &&
          (error.message.includes("fail closed") ||
            error.message.includes("client cannot author") ||
            error.message.includes("held short option")))
      ) {
        const status = error instanceof Error && error.message.includes("client cannot author")
          ? 400
          : 409;
        return json({ error: error instanceof Error ? error.message : "fail closed" }, status);
      }
      safeLog(`request failed: ${error instanceof Error ? error.message : "error"}`);
      return json({ error: "internal error" }, 500);
    }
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
  if (url.pathname === "/api/screen/calls" && request.method === "POST") {
    return handleScreen(request, env, userId, "call_screen");
  }
  const runMatch = /^\/api\/screen\/runs\/([^/]+)$/.exec(url.pathname);
  if (runMatch && request.method === "GET") {
    return handleGetRun(env, userId, runMatch[1]!);
  }

  if (url.pathname === "/api/orders" && request.method === "POST") {
    return json({ error: "client cannot author order intents" }, 400);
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
      return json({ error: "account_id is required; fail closed" }, 409);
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
      return json(
        { error: error instanceof Error ? error.message : "cost basis missing" },
        409,
      );
    }
  }
  const runId = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO screening_runs (id, user_id, run_type, status, params, created_at, completed_at)
     VALUES (?, ?, ?, 'completed', ?, ?, ?)`,
  )
    .bind(runId, userId, runType, JSON.stringify(params), now, now)
    .run();
  await env.DB.prepare("INSERT INTO screening_results (run_id, data) VALUES (?, ?)")
    .bind(runId, JSON.stringify({ symbols: body.symbols ?? [], params }))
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

async function refreshCalendar(env: Env): Promise<void> {
  if (env.ENVIRONMENT === "test") {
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
    const accountId = crypto.randomUUID();
    await ensureAccount(env.DB, userId, accountId);
    return accountId;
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
    return json(
      { error: error instanceof Error ? error.message : "client cannot author order intents" },
      400,
    );
  }
  const requestedAccount =
    (body.account_id as string | undefined) ||
    new URL(request.url).searchParams.get("account_id");
  const accountId = await resolveAccountId(env, userId, requestedAccount);
  if (!accountId) {
    return notFound();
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
  if (env.ENVIRONMENT === "test") {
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
      reasons: result.reasons,
      limit_price: result.limitPrice ?? null,
    });
  } catch (error) {
    if (error instanceof ProposalError) {
      return json({ error: error.message }, error.status);
    }
    if (
      error instanceof MissingRiskSource ||
      (error instanceof Error &&
        (error.message.includes("fail closed") ||
          error.message.includes("held short option") ||
          error.message.includes("proposal")))
    ) {
      return json({ error: error instanceof Error ? error.message : "fail closed" }, 409);
    }
    throw error;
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
  const now = testNow(request, env);
  if (env.ENVIRONMENT === "test") {
    await stub.rememberTestNow(now.toISOString());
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
      if (!message.includes("approved")) {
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
      const reasons = submitted.reasons ?? [];
      return json(
        {
          error:
            reasons.join("; ") ||
            "submit refused because another order on this underlying is still open",
          status: "rejected",
          approval_id: approvalId,
          reasons,
        },
        409,
      );
    }
    return json({
      status: submitted.status,
      approval_id: approvalId,
      client_order_id: submitted.clientOrderId,
      reasons: submitted.reasons,
      limit_price: submitted.brokerOrder?.limitPrice ?? null,
    });
  } catch (error) {
    if (error instanceof MissingRiskSource) {
      return json({ error: error.message }, 409);
    }
    const message = error instanceof Error ? error.message : "not found";
    if (
      message.includes("kill switch") ||
      message.includes("expired") ||
      message.includes("fail closed") ||
      message.includes("approved") ||
      message.includes("limit")
    ) {
      return json({ error: message }, 409);
    }
    return notFound();
  }
}

async function handleGetKill(env: Env, userId: string): Promise<Response> {
  const owned = await listOwnedAccounts(env.DB, userId);
  const accounts = [];
  for (const row of owned) {
    const stub = await stubFor(env, userId, row.account_id);
    const state = stub ? await stub.killSwitchState() : { tripped: false };
    accounts.push({
      account_id: row.account_id,
      kill_switch: Boolean(state.tripped),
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
    await stub.tripKillSwitch(String(body.reason ?? "account kill switch"));
  } else {
    await stub.clearKillSwitch();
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
      return json({ available: false, error: "account unavailable" }, 409);
    }
    return json({
      available: true,
      buying_power: snap.buyingPower,
      cash: snap.cash,
      portfolio_value: snap.equity,
      capital_at_risk: snap.capitalAtRisk,
      paper: true,
      live_trading_opt_in: false,
      budget: snap.budget,
    });
  } catch (error) {
    return json(
      {
        available: false,
        error: error instanceof Error ? error.message : "account unavailable",
      },
      409,
    );
  }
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
  return json({ status: "connected", provider: "alpaca", paper: true });
}

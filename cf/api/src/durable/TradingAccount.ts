import { DurableObject } from "cloudflare:workers";
import { ApprovalStore } from "../approval/memory";
import { FailClosedBrokerAdapter } from "../broker/closed";
import { FakeBrokerAdapter } from "../broker/fake";
import { AlpacaBrokerAdapter } from "../broker/alpaca";
import { assertNotLiveUrl } from "../broker/endpoints";
import type { BrokerAdapter } from "../broker/types";
import { decryptSecret, b64ToBytes } from "../crypto/envelope";
import {
  FailClosedEarningsProvider,
  FinnhubEarningsProvider,
  TestEarningsProvider,
  type EarningsProvider,
} from "../earnings";
import { OrderGateway, type GatewayResult } from "../gateway/orderGateway";
import { KillSwitchRegistry } from "../killSwitch";
import { OrderLedger, type LedgerEntry } from "../ledger/memory";
import type { OrderIntent, RiskContext } from "../risk/engine";
import {
  buildServerRiskInputs,
  MissingRiskSource,
  type ServerOrderRequest,
} from "../sources";
import {
  deriveProposal,
  listWheelProposals,
  type DerivedProposal,
} from "../proposals";
import { DEFAULT_RISK_CONFIG, type RiskConfig } from "../risk/config";
import { assertPaperOnlyBoot } from "../paperOnly";
import { capitalAtRisk, updateWheelState } from "../wheel/state";

interface AccountMeta {
  userId: string;
  accountId: string;
  paper: boolean;
  liveOptIn: boolean;
  budget: number;
}

export class TradingAccount extends DurableObject<Env> {
  private gateway: OrderGateway | null = null;
  private adapter: BrokerAdapter | null = null;
  private earnings: EarningsProvider = new FailClosedEarningsProvider();
  private testEarnings = new TestEarningsProvider();
  private chain: Promise<void> = Promise.resolve();
  private testNowIso: string | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.migrate();
      this.restore();
    });
  }

  private sql(): SqlStorage {
    return this.ctx.storage.sql;
  }

  private migrate(): void {
    this.sql().exec(`
      CREATE TABLE IF NOT EXISTS meta (
        k TEXT PRIMARY KEY,
        v TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ledger (
        client_order_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        intent_type TEXT NOT NULL,
        qty INTEGER NOT NULL,
        filled_qty INTEGER NOT NULL DEFAULT 0,
        notional REAL NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        submitted_at TEXT,
        broker_order_id TEXT,
        approval_id TEXT,
        reject_reasons TEXT,
        intent_payload TEXT,
        limit_price REAL,
        sent_limit_price REAL,
        filled_at TEXT
      );
      CREATE TABLE IF NOT EXISTS approvals (
        approval_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        client_order_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        decided_at TEXT,
        auto_approved INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS kill_switch (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        tripped INTEGER NOT NULL DEFAULT 0,
        reason TEXT
      );
      CREATE TABLE IF NOT EXISTS wheel_state (
        underlying TEXT PRIMARY KEY,
        state_json TEXT NOT NULL
      );
    `);
    this.sql().exec(
      "INSERT OR IGNORE INTO kill_switch (id, tripped, reason) VALUES (1, 0, NULL)",
    );
    try {
      this.sql().exec("ALTER TABLE ledger ADD COLUMN filled_qty INTEGER NOT NULL DEFAULT 0");
    } catch {
      // column already present
    }
    try {
      this.sql().exec("ALTER TABLE ledger ADD COLUMN limit_price REAL");
    } catch {
      // column already present
    }
    try {
      this.sql().exec("ALTER TABLE ledger ADD COLUMN sent_limit_price REAL");
    } catch {
      // column already present
    }
    try {
      this.sql().exec("ALTER TABLE ledger ADD COLUMN filled_at TEXT");
    } catch {
      // column already present
    }
  }

  private restore(): void {
    const ledger = new OrderLedger();
    const approvals = new ApprovalStore(DEFAULT_RISK_CONFIG);
    const kills = new KillSwitchRegistry();
    for (const row of this.sql().exec("SELECT * FROM ledger").toArray()) {
      ledger.reserve({
        clientOrderId: String(row.client_order_id),
        userId: String(row.user_id),
        accountId: String(row.account_id),
        symbol: String(row.symbol),
        intentType: String(row.intent_type),
        qty: Number(row.qty),
        notional: Number(row.notional),
        status: String(row.status),
        createdAt: new Date(String(row.created_at)),
        filledQty: row.filled_qty == null ? 0 : Number(row.filled_qty),
        submittedAt: row.submitted_at ? new Date(String(row.submitted_at)) : null,
        brokerOrderId: row.broker_order_id ? String(row.broker_order_id) : null,
        approvalId: row.approval_id ? String(row.approval_id) : null,
        rejectReasons: row.reject_reasons
          ? (JSON.parse(String(row.reject_reasons)) as string[])
          : [],
        intentPayload: row.intent_payload
          ? (JSON.parse(String(row.intent_payload)) as Record<string, unknown>)
          : null,
        limitPrice: row.limit_price == null ? null : Number(row.limit_price),
        sentLimitPrice: row.sent_limit_price == null ? null : Number(row.sent_limit_price),
        filledAt: row.filled_at ? new Date(String(row.filled_at)) : null,
      });
    }
    for (const row of this.sql().exec("SELECT * FROM approvals").toArray()) {
      approvals.load({
        approvalId: String(row.approval_id),
        userId: String(row.user_id),
        accountId: String(row.account_id),
        clientOrderId: String(row.client_order_id),
        createdAt: new Date(String(row.created_at)),
        expiresAt: new Date(String(row.expires_at)),
        status: String(row.status),
        decidedAt: row.decided_at ? new Date(String(row.decided_at)) : null,
        autoApproved: Boolean(row.auto_approved),
      });
    }
    const kill = this.sql().exec("SELECT tripped, reason FROM kill_switch WHERE id = 1").one();
    const meta = this.readMeta();
    if (kill && Number(kill.tripped) === 1 && meta) {
      kills.tripAccount(meta.accountId, String(kill.reason ?? "account kill switch"));
    }
    this.adapter = this.buildAdapterForEnvironment();
    if (
      this.env.ENVIRONMENT === "local" &&
      this.adapter instanceof FakeBrokerAdapter
    ) {
      const meta = this.readMeta();
      if (meta) {
        this.adapter.seedLocalPositions(meta.userId);
      }
    }
    this.gateway = new OrderGateway(this.adapter, {
      ledger,
      approvals,
      killSwitches: kills,
      autoApproveFlag: this.env.AUTO_APPROVE_WITHIN_LIMITS === "1",
      config: this.riskConfig(),
    });
  }

  private riskConfig(): RiskConfig {
    return {
      ...DEFAULT_RISK_CONFIG,
      paperOnly: this.env.PAPER_ONLY !== "false",
    };
  }

  private buildAdapterForEnvironment(): BrokerAdapter {
    const base = this.env.ALPACA_TRADING_BASE_URL;
    assertNotLiveUrl(base);
    if (this.env.ENVIRONMENT === "test" || this.env.ENVIRONMENT === "local") {
      this.earnings = this.testEarnings;
      const fake = new FakeBrokerAdapter(true);
      fake.now = () => this.clock();
      return fake;
    }
    return new FailClosedBrokerAdapter();
  }

  private async ensureProductionAdapter(): Promise<void> {
    if (this.env.ENVIRONMENT === "test" || this.env.ENVIRONMENT === "local") {
      return;
    }
    const meta = this.readMeta();
    if (!meta) {
      throw new Error("account not initialized");
    }
    const oauthToken = await this.loadStoredKey(meta.userId, "alpaca", "oauth_token");
    const apiKey = await this.loadStoredKey(meta.userId, "alpaca", "api_key");
    const secretKey = await this.loadStoredKey(meta.userId, "alpaca", "secret_key");
    const auth = oauthToken
      ? { oauthToken }
      : apiKey && secretKey
        ? { apiKey, secretKey }
        : null;
    if (!auth) {
      throw new MissingRiskSource("broker token missing; fail closed");
    }
    this.adapter = new AlpacaBrokerAdapter(auth, {
      paper: true,
      urlOverride: this.env.ALPACA_TRADING_BASE_URL,
    });
    const finnhubKey = await this.loadStoredKey(meta.userId, "finnhub", "api_key");
    this.earnings = new FinnhubEarningsProvider(
      this.env.FINNHUB_API_KEY || finnhubKey || undefined,
    );
    const gateway = this.requireGateway();
    gateway.adapter = this.adapter;
  }

  private async loadStoredKey(
    userId: string,
    provider: string,
    keyName: string,
  ): Promise<string | null> {
    const row = await this.env.DB.prepare(
      "SELECT encrypted_value, encrypted_dek, nonce, dek_nonce FROM api_keys WHERE user_id = ? AND provider = ? AND key_name = ?",
    )
      .bind(userId, provider, keyName)
      .first<{
        encrypted_value: string;
        encrypted_dek: string;
        nonce: string;
        dek_nonce: string;
      }>();
    if (!row) {
      return null;
    }
    return decryptSecret(
      {
        encryptedValue: b64ToBytes(row.encrypted_value),
        encryptedDek: b64ToBytes(row.encrypted_dek),
        nonce: b64ToBytes(row.nonce),
        dekNonce: b64ToBytes(row.dek_nonce),
      },
      this.env.WHEEL_TOKEN_KEK,
    );
  }

  private readMeta(): AccountMeta | null {
    const row = this.sql().exec("SELECT v FROM meta WHERE k = 'account'").toArray()[0];
    if (!row) {
      return null;
    }
    return JSON.parse(String(row.v)) as AccountMeta;
  }

  async ensureAccount(meta: AccountMeta): Promise<void> {
    const existing = this.readMeta();
    if (existing && existing.userId !== meta.userId) {
      throw new Error("account ownership mismatch");
    }
    this.sql().exec(
      "INSERT OR REPLACE INTO meta (k, v) VALUES ('account', ?)",
      JSON.stringify({ ...meta, budget: requireBudget(meta.budget) }),
    );
    if (
      this.env.ENVIRONMENT === "local" &&
      this.adapter instanceof FakeBrokerAdapter
    ) {
      this.adapter.now = () => this.clock();
      this.adapter.seedLocalPositions(meta.userId);
    }
  }

  async configureTestSources(flags: {
    missingQuote?: boolean;
    staleQuote?: boolean;
    missingAccount?: boolean;
    missingEarnings?: boolean;
    holdSymbol?: string;
    holdShares?: string;
    shareCostBasis?: number;
    quoteBid?: number;
    quoteAsk?: number;
    failOpenOrders?: boolean;
    failStatusLookup?: boolean;
    fillOrders?: boolean;
    fillFilledAt?: string | null;
    closeSymbol?: string;
    openOrdersDelayMs?: number;
    accountBuyingPower?: number;
    accountCash?: number;
    accountEquity?: number;
  }): Promise<void> {
    if (this.env.ENVIRONMENT !== "test") {
      throw new Error("test sources are not available");
    }
    const adapter = this.adapter;
    if (adapter instanceof FakeBrokerAdapter) {
      adapter.missingQuote = Boolean(flags.missingQuote);
      adapter.staleQuote = Boolean(flags.staleQuote);
      adapter.missingAccount = Boolean(flags.missingAccount);
      adapter.failOpenOrders = Boolean(flags.failOpenOrders);
      adapter.failStatusLookup = Boolean(flags.failStatusLookup);
      adapter.openOrdersDelayMs = Number(flags.openOrdersDelayMs ?? 0);
      if (flags.fillOrders) {
        adapter.fillOpenOrders(
          flags.fillFilledAt === undefined
            ? undefined
            : flags.fillFilledAt
              ? new Date(flags.fillFilledAt)
              : null,
        );
      }
      if (flags.closeSymbol) {
        adapter.closeHeldOption(flags.closeSymbol);
      }
      if (flags.accountBuyingPower != null) {
        adapter.account.buyingPower = flags.accountBuyingPower;
      }
      if (flags.accountCash != null) {
        adapter.account.cash = flags.accountCash;
      }
      if (flags.accountEquity != null) {
        adapter.account.equity = flags.accountEquity;
        adapter.account.lastEquity = flags.accountEquity;
      }
      if (flags.holdSymbol) {
        adapter.setPositions([
          {
            symbol: flags.holdSymbol,
            qty: -1,
            assetClass: "us_option",
            avgEntryPrice: 1.25,
          },
        ]);
      }
      if (flags.holdShares) {
        adapter.setPositions([
          {
            symbol: flags.holdShares,
            qty: 100,
            assetClass: "us_equity",
            avgEntryPrice: flags.shareCostBasis ?? 40,
          },
        ]);
      }
      if (flags.quoteBid != null && flags.quoteAsk != null) {
        adapter.quotes.set("AAPL260717P00050000", {
          symbol: "AAPL260717P00050000",
          bid: flags.quoteBid,
          ask: flags.quoteAsk,
          timestamp: new Date(),
          delta: -0.2,
        });
      }
    }
    this.testEarnings.missing = Boolean(flags.missingEarnings);
  }

  async seedLedgerForTest(input: {
    userId: string;
    accountId: string;
    symbol: string;
    status: string;
    createdAt: string;
    filledAt?: string;
    clientOrderId?: string;
    notional?: number;
  }): Promise<void> {
    if (this.env.ENVIRONMENT !== "test") {
      throw new Error("test seed is not available");
    }
    this.requireGateway().ledger.reserve({
      clientOrderId: input.clientOrderId ?? `seed-${input.symbol}-${input.status}`,
      userId: input.userId,
      accountId: input.accountId,
      symbol: input.symbol,
      intentType: "sell_put",
      qty: 1,
      filledQty: input.status === "filled" ? 1 : 0,
      notional: input.notional ?? 5500,
      limitPrice: 1.24,
      status: input.status,
      createdAt: new Date(input.createdAt),
      filledAt: input.filledAt ? new Date(input.filledAt) : null,
      rejectReasons: [],
    });
    await this.persist();
  }

  async seedApprovedForTest(input: {
    userId: string;
    accountId: string;
    symbol: string;
    nowIso: string;
  }): Promise<string> {
    if (this.env.ENVIRONMENT !== "test") {
      throw new Error("test seed is not available");
    }
    const clientOrderId = `seed-${input.symbol}`;
    this.requireGateway().ledger.reserve({
      clientOrderId,
      userId: input.userId,
      accountId: input.accountId,
      symbol: input.symbol,
      intentType: "sell_put",
      qty: 1,
      filledQty: 0,
      notional: 5500,
      limitPrice: 1.24,
      status: "approved",
      createdAt: new Date(input.nowIso),
      rejectReasons: [],
    });
    const approval = this.requireGateway().approvals.create({
      userId: input.userId,
      accountId: input.accountId,
      clientOrderId,
      now: new Date(input.nowIso),
    });
    this.requireGateway().approvals.approve(approval.approvalId, input.userId, new Date(input.nowIso));
    await this.persist();
    return approval.approvalId;
  }

  private async persist(): Promise<void> {
    if (!this.gateway) {
      return;
    }
    const meta = this.readMeta();
    if (!meta) {
      return;
    }
    for (const entry of this.gateway.ledger.listForUser(meta.userId)) {
      this.writeLedger(entry);
      await this.writeD1Ledger(entry);
    }
    for (const approval of this.gateway.approvals.listForUser(meta.userId)) {
      this.sql().exec(
        `INSERT OR REPLACE INTO approvals
         (approval_id, user_id, account_id, client_order_id, status, created_at, expires_at, decided_at, auto_approved)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        approval.approvalId,
        approval.userId,
        approval.accountId,
        approval.clientOrderId,
        approval.status,
        approval.createdAt.toISOString(),
        approval.expiresAt.toISOString(),
        approval.decidedAt ? approval.decidedAt.toISOString() : null,
        approval.autoApproved ? 1 : 0,
      );
    }
    const tripped = this.gateway.killSwitches.accountTripped(meta.accountId);
    const reason = tripped
      ? this.gateway.killSwitches.accountReason(meta.accountId) ?? ""
      : null;
    this.sql().exec(
      "UPDATE kill_switch SET tripped = ?, reason = ? WHERE id = 1",
      tripped ? 1 : 0,
      reason,
    );
    await this.env.DB.prepare(
      "UPDATE account_settings SET kill_switch = ?, updated_at = ? WHERE user_id = ? AND account_id = ?",
    )
      .bind(tripped ? 1 : 0, new Date().toISOString(), meta.userId, meta.accountId)
      .run();
  }

  private writeLedger(entry: LedgerEntry): void {
    this.sql().exec(
      `INSERT OR REPLACE INTO ledger
       (client_order_id, user_id, account_id, symbol, intent_type, qty, filled_qty, notional, status,
        created_at, submitted_at, broker_order_id, approval_id, reject_reasons, intent_payload,
        limit_price, sent_limit_price, filled_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.clientOrderId,
      entry.userId,
      entry.accountId,
      entry.symbol,
      entry.intentType,
      entry.qty,
      entry.filledQty ?? 0,
      entry.notional,
      entry.status,
      entry.createdAt.toISOString(),
      entry.submittedAt ? entry.submittedAt.toISOString() : null,
      entry.brokerOrderId ?? null,
      entry.approvalId ?? null,
      JSON.stringify(entry.rejectReasons ?? []),
      entry.intentPayload ? JSON.stringify(entry.intentPayload) : null,
      entry.limitPrice ?? null,
      entry.sentLimitPrice ?? null,
      entry.filledAt ? entry.filledAt.toISOString() : null,
    );
  }

  private async writeD1Ledger(entry: LedgerEntry): Promise<void> {
    await this.env.DB.prepare(
      `INSERT INTO order_ledger
       (id, user_id, account_id, client_order_id, symbol, intent_type, qty, notional, status,
        broker_order_id, approval_id, reject_reasons, intent_payload, created_at, submitted_at,
        limit_price, sent_limit_price, filled_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, client_order_id) DO UPDATE SET
         status = excluded.status,
         broker_order_id = excluded.broker_order_id,
         approval_id = excluded.approval_id,
         reject_reasons = excluded.reject_reasons,
         intent_payload = excluded.intent_payload,
         submitted_at = excluded.submitted_at,
         limit_price = excluded.limit_price,
         sent_limit_price = excluded.sent_limit_price,
         filled_at = excluded.filled_at`,
    )
      .bind(
        `${entry.userId}:${entry.clientOrderId}`,
        entry.userId,
        entry.accountId,
        entry.clientOrderId,
        entry.symbol,
        entry.intentType,
        entry.qty,
        entry.notional,
        entry.status,
        entry.brokerOrderId ?? null,
        entry.approvalId ?? null,
        JSON.stringify(entry.rejectReasons ?? []),
        entry.intentPayload ? JSON.stringify(entry.intentPayload) : null,
        entry.createdAt.toISOString(),
        entry.submittedAt ? entry.submittedAt.toISOString() : null,
        entry.limitPrice ?? null,
        entry.sentLimitPrice ?? null,
        entry.filledAt ? entry.filledAt.toISOString() : null,
      )
      .run();
  }

  private requireGateway(): OrderGateway {
    if (!this.gateway) {
      this.restore();
    }
    if (!this.gateway) {
      throw new Error("gateway unavailable");
    }
    return this.gateway;
  }

  private async applyGlobalKillSwitch(): Promise<void> {
    const row = await this.env.DB.prepare(
      "SELECT tripped, reason FROM global_kill_switch WHERE id = 1",
    ).first<{ tripped: number; reason: string | null }>();
    const gateway = this.requireGateway();
    if (row && Number(row.tripped) === 1) {
      gateway.killSwitches.tripGlobal(row.reason ?? "global kill switch");
    } else {
      gateway.killSwitches.clearGlobal();
    }
  }

  async runAlarmForTest(): Promise<void> {
    if (this.env.ENVIRONMENT !== "test") {
      throw new Error("test alarm is not available");
    }
    await this.alarm();
  }

  async rememberTestNow(nowIso: string): Promise<void> {
    if (this.env.ENVIRONMENT === "test" || this.env.ENVIRONMENT === "local") {
      this.testNowIso = nowIso;
    }
  }

  async currentTimeIso(): Promise<string> {
    return this.clock().toISOString();
  }

  private clock(nowIso?: string): Date {
    if (
      (this.env.ENVIRONMENT === "test" || this.env.ENVIRONMENT === "local") &&
      this.testNowIso
    ) {
      return new Date(this.testNowIso);
    }
    return nowIso ? new Date(nowIso) : new Date();
  }

  private async serverInputs(
    request: ServerOrderRequest,
    now: Date,
  ): Promise<{ intent: OrderIntent; context: RiskContext }> {
    await this.ensureProductionAdapter();
    const meta = this.readMeta();
    if (!meta) {
      throw new Error("account not initialized");
    }
    const built = await buildServerRiskInputs({
      request,
      adapter: this.requireGateway().adapter,
      earnings: this.earnings,
      ledger: this.requireGateway().ledger,
      budget: requireBudget(meta.budget),
      now,
    });
    if (this.env.ENVIRONMENT === "test" || this.env.ENVIRONMENT === "local") {
      const adapter = this.adapter;
      if (!(adapter instanceof FakeBrokerAdapter && adapter.staleQuote)) {
        built.intent.quoteTimestamp = new Date(now.getTime() - 30_000);
      } else {
        built.intent.quoteTimestamp = new Date(now.getTime() - 2 * 3600_000);
      }
    }
    return built;
  }

  async heldShareCostBasis(underlying: string): Promise<number> {
    await this.ensureProductionAdapter();
    const positions = await this.requireGateway().adapter.getPositions();
    const shares = positions.find(
      (pos) => pos.symbol === underlying.toUpperCase() && Number(pos.qty) >= 100,
    );
    const costBasis = Number(shares?.avgEntryPrice);
    if (!shares || !Number.isFinite(costBasis) || costBasis <= 0) {
      throw new Error("covered-call cost basis missing; fail closed");
    }
    return costBasis;
  }

  async listProposals(): Promise<DerivedProposal[]> {
    await this.ensureProductionAdapter();
    return listWheelProposals(this.requireGateway().adapter);
  }

  private withAccountLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async proposeAndQueue(input: {
    userId: string;
    accountId: string;
    underlying: string;
    choice: string;
    nowIso: string;
  }): Promise<GatewayResult> {
    return this.withAccountLock(() => this.proposeAndQueueLocked(input));
  }

  private async reconcileOrderStatuses(): Promise<void> {
    await this.ensureProductionAdapter();
    const meta = this.readMeta();
    if (!meta) {
      return;
    }
    const adapter = this.requireGateway().adapter;
    for (const entry of this.requireGateway().ledger.listForUser(meta.userId)) {
      if (["rejected", "expired", "canceled", "cancelled", "filled"].includes(entry.status)) {
        continue;
      }
      if (!["submitted", "submitting", "accepted", "partially_filled"].includes(entry.status)) {
        continue;
      }
      let found = null;
      try {
        found = await adapter.getOrderByClientId(entry.clientOrderId);
        if (!found && entry.brokerOrderId) {
          found = await adapter.getOrderByBrokerId(entry.brokerOrderId);
        }
      } catch {
        continue;
      }
      if (!found) {
        continue;
      }
      entry.filledQty = Number(found.filledQty ?? 0);
      const status = found.status.toLowerCase();
      const next =
        status === "filled"
          ? "filled"
          : status === "partially_filled"
            ? "partially_filled"
            : status === "canceled" || status === "cancelled"
              ? "canceled"
              : status === "expired"
                ? "expired"
                : status === "rejected"
                  ? "rejected"
                  : status === "accepted"
                    ? "accepted"
                    : null;
      if (next) {
        try {
          this.requireGateway().ledger.markStatus(
            meta.userId,
            entry.clientOrderId,
            next,
            undefined,
            found.filledAt ?? this.clock(),
          );
        } catch {
          // Keep the prior status so exposure stays counted.
        }
      }
    }
  }

  private async proposeAndQueueLocked(input: {
    userId: string;
    accountId: string;
    underlying: string;
    choice: string;
    nowIso: string;
  }): Promise<GatewayResult> {
    await this.ensureProductionAdapter();
    await this.reconcileOrderStatuses();
    let derived;
    try {
      const occupied = this.requireGateway()
        .ledger.listForUser(input.userId)
        .filter((entry) =>
          ["pending_approval", "approved", "submitting", "submitted"].includes(
            entry.status,
          ),
        )
        .map((entry) => entry.symbol);
      const openOrders = await this.requireGateway().adapter.getOpenOrders();
      occupied.push(...openOrders.map((order) => order.symbol));
      derived = await deriveProposal(
        this.requireGateway().adapter,
        input.underlying,
        input.choice,
        occupied,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "proposal refused";
      throw new Error(message.includes("fail closed") ? message : `${message}; fail closed`);
    }
    const { intentIdempotencyKeyFromPayload } = await import("../gateway/idempotency");
    const priorTerminal = this.requireGateway()
      .ledger.listForUser(input.userId)
      .filter(
        (entry) =>
          entry.symbol === derived.symbol &&
          ["filled", "canceled", "cancelled", "expired", "rejected"].includes(entry.status),
      ).length;
    const idempotencyKey = await intentIdempotencyKeyFromPayload({
      user_id: input.userId,
      account_id: input.accountId,
      symbol: derived.symbol,
      underlying: derived.underlying,
      side: derived.side,
      qty: derived.qty,
      intent_type: derived.intentType,
      cycle: priorTerminal,
    });
    return this.requestOrderFromClient(
      {
        userId: input.userId,
        accountId: input.accountId,
        symbol: derived.symbol,
        qty: derived.qty,
        side: derived.side,
        intentType: derived.intentType,
        idempotencyKey,
      },
      input.nowIso,
    );
  }

  async accountSnapshot(): Promise<{
    buyingPower: number | null;
    cash: number | null;
    equity: number | null;
    capitalAtRisk: number;
    budget: number;
  }> {
    await this.ensureProductionAdapter();
    const meta = this.readMeta();
    if (!meta) {
      throw new Error("account not initialized");
    }
    const account = await this.requireGateway().adapter.getAccount();
    const positions = await this.requireGateway().adapter.getPositions();
    return {
      buyingPower: account.buyingPower,
      cash: account.cash,
      equity: account.equity,
      capitalAtRisk: capitalAtRisk(positions),
      budget: requireBudget(meta.budget),
    };
  }

  async requestOrderFromClient(
    request: ServerOrderRequest,
    nowIso: string,
  ): Promise<GatewayResult> {
    assertPaperOnlyBoot(this.env);
    await this.applyGlobalKillSwitch();
    let built;
    try {
      built = await this.serverInputs(request, new Date(nowIso));
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "fail closed");
    }
    const result = await this.requireGateway().requestOrder(
      built.intent,
      built.context,
      new Date(nowIso),
    );
    const entry = this.requireGateway().ledger.get(request.userId, request.idempotencyKey);
    if (entry) {
      entry.intentPayload = {
        symbol: request.symbol,
        qty: request.qty,
        side: request.side,
        intentType: request.intentType,
        limit_price: entry.limitPrice ?? null,
      };
    }
    await this.persist();
    await this.scheduleAlarm();
    return result;
  }

  async approve(approvalId: string, userId: string, nowIso: string): Promise<void> {
    return this.withAccountLock(() => this.approveLocked(approvalId, userId, nowIso));
  }

  private async approveLocked(approvalId: string, userId: string, nowIso: string): Promise<void> {
    this.requireGateway().approvals.approve(approvalId, userId, new Date(nowIso));
    const approval = this.requireGateway().approvals.get(approvalId);
    if (approval) {
      const entry = this.requireGateway().ledger.get(userId, approval.clientOrderId);
      if (entry?.status === "pending_approval") {
        this.requireGateway().ledger.markStatus(
          userId,
          approval.clientOrderId,
          "approved",
          "pending_approval",
        );
      }
    }
    await this.persist();
    await this.scheduleAlarm();
  }

  async reject(approvalId: string, userId: string, nowIso: string): Promise<void> {
    return this.withAccountLock(() => this.rejectLocked(approvalId, userId, nowIso));
  }

  private async rejectLocked(approvalId: string, userId: string, nowIso: string): Promise<void> {
    this.requireGateway().approvals.reject(approvalId, userId, new Date(nowIso));
    const approval = this.requireGateway().approvals.get(approvalId);
    if (approval) {
      const entry = this.requireGateway().ledger.get(userId, approval.clientOrderId);
      if (entry && (entry.status === "pending_approval" || entry.status === "approved")) {
        this.requireGateway().ledger.markStatus(userId, approval.clientOrderId, "rejected");
      }
    }
    await this.persist();
    await this.scheduleAlarm();
  }

  async submitApproved(input: {
    userId: string;
    approvalId: string;
    nowIso: string;
  }): Promise<GatewayResult> {
    return this.withAccountLock(() => this.submitApprovedLocked(input));
  }

  private async submitApprovedLocked(input: {
    userId: string;
    approvalId: string;
    nowIso: string;
  }): Promise<GatewayResult> {
    assertPaperOnlyBoot(this.env);
    await this.reconcileOrderStatuses();
    await this.applyGlobalKillSwitch();
    const approval = this.requireGateway().approvals.get(input.approvalId);
    if (!approval || approval.userId !== input.userId) {
      throw new Error("approval not found");
    }
    const entry = this.requireGateway().ledger.get(input.userId, approval.clientOrderId);
    if (!entry) {
      throw new Error("ledger entry missing for approval");
    }
    let built;
    try {
      built = await this.serverInputs(
        {
          userId: input.userId,
          accountId: entry.accountId,
          symbol: entry.symbol,
          qty: entry.qty,
          side:
            entry.intentType === "close_position" || entry.intentType === "liquidate"
              ? "buy"
              : "sell",
          intentType: entry.intentType,
          idempotencyKey: entry.clientOrderId,
        },
        new Date(input.nowIso),
      );
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "fail closed");
    }
    const result = await this.requireGateway().submitApprovedOrder({
      userId: input.userId,
      approvalId: input.approvalId,
      intent: built.intent,
      context: built.context,
      now: new Date(input.nowIso),
    });
    await this.persist();
    await this.scheduleAlarm();
    return result;
  }

  async submitApprovedOrders(nowIso: string): Promise<GatewayResult[]> {
    return this.withAccountLock(() =>
      this.submitApprovedOrdersLocked(this.clock(nowIso).toISOString()),
    );
  }

  private async submitApprovedOrdersLocked(nowIso: string): Promise<GatewayResult[]> {
    const meta = this.readMeta();
    if (!meta) {
      return [];
    }
    const results: GatewayResult[] = [];
    for (const approval of this.requireGateway().approvals.listForUser(meta.userId)) {
      if (approval.status !== "approved") {
        continue;
      }
      const entry = this.requireGateway().ledger.get(meta.userId, approval.clientOrderId);
      if (!entry || entry.status !== "approved") {
        continue;
      }
      try {
        results.push(
          await this.submitApprovedLocked({
            userId: meta.userId,
            approvalId: approval.approvalId,
            nowIso,
          }),
        );
      } catch (error) {
        results.push({
          status: "approved",
          clientOrderId: approval.clientOrderId,
          approvalId: approval.approvalId,
          reasons: [error instanceof Error ? error.message : "submit refused"],
          idempotentReplay: false,
        });
      }
    }
    return results;
  }

  async reconcile(nowIso: string): Promise<GatewayResult[]> {
    return this.withAccountLock(() => this.reconcileLocked(nowIso));
  }

  private async reconcileLocked(nowIso: string): Promise<GatewayResult[]> {
    try {
      await this.ensureProductionAdapter();
      await this.reconcileOrderStatuses();
    } catch (error) {
      const reason = error instanceof Error ? error.message : "cannot reconcile";
      return [
        {
          status: "submitting",
          clientOrderId: "",
          reasons: [`cannot reconcile: ${reason}`],
          idempotentReplay: true,
        },
      ];
    }
    const results = await this.requireGateway().reconcileSubmittingOrders(
      undefined,
      new Date(nowIso),
    );
    await this.persist();
    await this.scheduleAlarm();
    return results;
  }

  async tripKillSwitch(reason: string): Promise<{ canceled: string[]; cancelErrors: string[] }> {
    const meta = this.readMeta();
    if (!meta) {
      throw new Error("account not initialized");
    }
    this.requireGateway().killSwitches.tripAccount(meta.accountId, reason);
    const canceled: string[] = [];
    const cancelErrors: string[] = [];
    try {
      await this.ensureProductionAdapter();
      const open = await this.requireGateway().adapter.getOpenOrders();
      for (const order of open) {
        try {
          if (order.brokerOrderId) {
            await this.requireGateway().adapter.cancelOrder(order.brokerOrderId);
          }
          const entry = this.requireGateway().ledger.get(meta.userId, order.clientOrderId);
          if (
            entry &&
            ["submitted", "accepted", "partially_filled", "submitting"].includes(entry.status)
          ) {
            this.requireGateway().ledger.markStatus(
              meta.userId,
              entry.clientOrderId,
              "canceled",
            );
          }
          canceled.push(order.clientOrderId || order.brokerOrderId);
        } catch (error) {
          cancelErrors.push(error instanceof Error ? error.message : "cancel failed");
        }
      }
    } catch (error) {
      cancelErrors.push(error instanceof Error ? error.message : "open orders unavailable");
    }
    await this.persist();
    await this.scheduleAlarm();
    return { canceled, cancelErrors };
  }

  async clearKillSwitch(): Promise<void> {
    const meta = this.readMeta();
    if (!meta) {
      throw new Error("account not initialized");
    }
    this.requireGateway().killSwitches.clearAccount(meta.accountId);
    await this.persist();
  }

  async killSwitchState(): Promise<{ tripped: boolean; reason: string | null }> {
    const meta = this.readMeta();
    if (!meta) {
      return { tripped: false, reason: null };
    }
    const tripped = this.requireGateway().killSwitches.accountTripped(meta.accountId);
    return {
      tripped,
      reason: tripped
        ? this.requireGateway().killSwitches.accountReason(meta.accountId) ?? null
        : null,
    };
  }

  async snapshot(userId: string): Promise<{
    orders: LedgerEntry[];
    approvals: Array<{
      approvalId: string;
      userId: string;
      accountId: string;
      clientOrderId: string;
      createdAt: Date;
      expiresAt: Date;
      expiresAtIso: string;
      status: string;
      decidedAt?: Date | null;
      autoApproved: boolean;
      symbol: string | null;
      intentType: string | null;
      limitPrice: number | null;
      reasons: string[];
    }>;
    killSwitch: boolean;
    wheel: Record<string, unknown>;
    positions: Awaited<ReturnType<BrokerAdapter["getPositions"]>>;
  }> {
    const meta = this.readMeta();
    if (!meta || meta.userId !== userId) {
      throw new Error("not found");
    }
    await this.ensureProductionAdapter();
    const gateway = this.requireGateway();
    const positions = await gateway.adapter.getPositions();
    const wheel = updateWheelState(positions);
    const orders = gateway.ledger.listForUser(userId);
    const approvals = gateway.approvals.listForUser(userId).map((approval) => {
      gateway.approvals.refresh(approval, this.clock());
      const entry = orders.find((row) => row.clientOrderId === approval.clientOrderId);
      return {
        ...approval,
        symbol: entry?.symbol ?? null,
        intentType: entry?.intentType ?? null,
        limitPrice: entry?.limitPrice ?? null,
        expiresAt: approval.expiresAt,
        expiresAtIso: approval.expiresAt.toISOString(),
        reasons: entry?.rejectReasons ?? [],
      };
    });
    return {
      orders,
      approvals,
      killSwitch: gateway.killSwitches.accountTripped(meta.accountId),
      wheel,
      positions,
    };
  }

  override async alarm(): Promise<void> {
    return this.withAccountLock(() => this.alarmLocked());
  }

  private async alarmLocked(): Promise<void> {
    const now = this.clock();
    try {
      await this.ensureProductionAdapter();
    } catch (error) {
      await this.ctx.storage.put(
        "reconcile_error",
        error instanceof Error ? error.message : "cannot reconcile",
      );
      await this.ctx.storage.setAlarm(Date.now() + 1_000);
      return;
    }
    const gateway = this.requireGateway();
    const meta = this.readMeta();
    if (meta) {
      for (const approval of gateway.approvals.listForUser(meta.userId)) {
        gateway.approvals.refresh(approval, now);
        if (approval.status === "expired") {
          const entry = gateway.ledger.get(meta.userId, approval.clientOrderId);
          if (entry && entry.status === "pending_approval") {
            gateway.ledger.markStatus(meta.userId, approval.clientOrderId, "expired");
          }
        }
      }
    }
    await this.reconcileOrderStatuses();
    await this.submitApprovedOrdersLocked(now.toISOString());
    await this.reconcileLocked(now.toISOString());
    await this.persist();
    await this.scheduleAlarm();
  }

  private needsAlarm(): boolean {
    const meta = this.readMeta();
    if (!meta) {
      return false;
    }
    const gateway = this.requireGateway();
    for (const approval of gateway.approvals.listForUser(meta.userId)) {
      if (approval.status === "pending" || approval.status === "approved") {
        return true;
      }
    }
    for (const entry of gateway.ledger.listForUser(meta.userId)) {
      if (
        [
          "pending_approval",
          "approved",
          "submitting",
          "submitted",
          "accepted",
          "partially_filled",
        ].includes(entry.status)
      ) {
        return true;
      }
    }
    return false;
  }

  private async scheduleAlarm(): Promise<void> {
    if (this.needsAlarm()) {
      await this.ctx.storage.setAlarm(Date.now() + 1_000);
      return;
    }
    await this.ctx.storage.deleteAlarm();
  }
}

function requireBudget(budget: number | null | undefined): number {
  if (budget == null || !Number.isFinite(Number(budget))) {
    throw new Error("account budget missing; fail closed");
  }
  return Number(budget);
}

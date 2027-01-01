import { DurableObject } from "cloudflare:workers";
import { ApprovalStore } from "../approval/memory";
import { FakeBrokerAdapter } from "../broker/fake";
import { AlpacaBrokerAdapter } from "../broker/alpaca";
import { assertNotLiveUrl } from "../broker/endpoints";
import { OrderGateway, type GatewayResult } from "../gateway/orderGateway";
import { KillSwitchRegistry } from "../killSwitch";
import { OrderLedger, type LedgerEntry } from "../ledger/memory";
import { DEFAULT_RISK_CONFIG } from "../risk/config";
import type { OrderIntent, RiskContext } from "../risk/engine";
import { updateWheelState } from "../wheel/state";

interface AccountMeta {
  userId: string;
  accountId: string;
  paper: boolean;
  liveOptIn: boolean;
}

export class TradingAccount extends DurableObject<Env> {
  private gateway: OrderGateway | null = null;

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
        notional REAL NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        submitted_at TEXT,
        broker_order_id TEXT,
        approval_id TEXT,
        reject_reasons TEXT,
        intent_payload TEXT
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
        submittedAt: row.submitted_at ? new Date(String(row.submitted_at)) : null,
        brokerOrderId: row.broker_order_id ? String(row.broker_order_id) : null,
        approvalId: row.approval_id ? String(row.approval_id) : null,
        rejectReasons: row.reject_reasons
          ? (JSON.parse(String(row.reject_reasons)) as string[])
          : [],
        intentPayload: row.intent_payload
          ? (JSON.parse(String(row.intent_payload)) as Record<string, unknown>)
          : null,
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
    const adapter = this.buildAdapter();
    this.gateway = new OrderGateway(adapter, {
      ledger,
      approvals,
      killSwitches: kills,
      autoApproveFlag: this.env.AUTO_APPROVE_WITHIN_LIMITS === "1",
    });
  }

  private buildAdapter() {
    const base = this.env.ALPACA_TRADING_BASE_URL;
    assertNotLiveUrl(base);
    if (this.env.ENVIRONMENT === "test" || this.env.ENVIRONMENT === "local") {
      if (base.includes("127.0.0.1") || base.includes("localhost") || this.env.ENVIRONMENT === "test") {
        return new FakeBrokerAdapter(true);
      }
    }
    return new AlpacaBrokerAdapter(
      { apiKey: "unused", secretKey: "unused" },
      { paper: true, urlOverride: base },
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
      JSON.stringify(meta),
    );
  }

  private persist(): void {
    if (!this.gateway) {
      return;
    }
    for (const entry of this.gateway.ledger.listByStatus("pending_approval")
      .concat(this.gateway.ledger.listByStatus("approved"))
      .concat(this.gateway.ledger.listByStatus("submitting"))
      .concat(this.gateway.ledger.listByStatus("submitted"))
      .concat(this.gateway.ledger.listByStatus("rejected"))
      .concat(this.gateway.ledger.listByStatus("expired"))) {
      this.writeLedger(entry);
    }
    // Also persist any other statuses by scanning via listForUser if meta exists.
    const meta = this.readMeta();
    if (meta) {
      for (const entry of this.gateway.ledger.listForUser(meta.userId)) {
        this.writeLedger(entry);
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
      this.sql().exec(
        "UPDATE kill_switch SET tripped = ?, reason = ? WHERE id = 1",
        tripped ? 1 : 0,
        tripped ? this.gateway.killSwitches.accountReason(meta.accountId) ?? "" : null,
      );
    }
  }

  private writeLedger(entry: LedgerEntry): void {
    this.sql().exec(
      `INSERT OR REPLACE INTO ledger
       (client_order_id, user_id, account_id, symbol, intent_type, qty, notional, status,
        created_at, submitted_at, broker_order_id, approval_id, reject_reasons, intent_payload)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.clientOrderId,
      entry.userId,
      entry.accountId,
      entry.symbol,
      entry.intentType,
      entry.qty,
      entry.notional,
      entry.status,
      entry.createdAt.toISOString(),
      entry.submittedAt ? entry.submittedAt.toISOString() : null,
      entry.brokerOrderId ?? null,
      entry.approvalId ?? null,
      JSON.stringify(entry.rejectReasons ?? []),
      entry.intentPayload ? JSON.stringify(entry.intentPayload) : null,
    );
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

  async requestOrder(
    intent: OrderIntent,
    context: RiskContext,
    nowIso: string,
  ): Promise<GatewayResult> {
    const result = await this.requireGateway().requestOrder(
      reviveIntent(intent),
      reviveContext(context, nowIso),
      new Date(nowIso),
    );
    this.persist();
    await this.scheduleAlarm();
    return result;
  }

  async approve(approvalId: string, userId: string, nowIso: string): Promise<void> {
    this.requireGateway().approvals.approve(approvalId, userId, new Date(nowIso));
    const approval = this.requireGateway().approvals.get(approvalId);
    if (approval) {
      this.requireGateway().ledger.markStatus(userId, approval.clientOrderId, "approved");
    }
    this.persist();
  }

  async submitApproved(input: {
    userId: string;
    approvalId: string;
    intent: OrderIntent;
    context: RiskContext;
    nowIso: string;
  }): Promise<GatewayResult> {
    const result = await this.requireGateway().submitApprovedOrder({
      userId: input.userId,
      approvalId: input.approvalId,
      intent: reviveIntent(input.intent),
      context: reviveContext(input.context, input.nowIso),
      now: new Date(input.nowIso),
    });
    this.persist();
    return result;
  }

  async reconcile(nowIso: string): Promise<GatewayResult[]> {
    const results = await this.requireGateway().reconcileSubmittingOrders(
      undefined,
      new Date(nowIso),
    );
    this.persist();
    return results;
  }

  async tripKillSwitch(reason: string): Promise<void> {
    const meta = this.readMeta();
    if (!meta) {
      throw new Error("account not initialized");
    }
    this.requireGateway().killSwitches.tripAccount(meta.accountId, reason);
    this.persist();
  }

  async snapshot(userId: string): Promise<{
    orders: LedgerEntry[];
    approvals: ReturnType<ApprovalStore["listForUser"]>;
    killSwitch: boolean;
    wheel: Record<string, unknown>;
  }> {
    const meta = this.readMeta();
    if (!meta || meta.userId !== userId) {
      throw new Error("not found");
    }
    const gateway = this.requireGateway();
    const positions = await gateway.adapter.getPositions();
    const wheel = updateWheelState(positions);
    return {
      orders: gateway.ledger.listForUser(userId),
      approvals: gateway.approvals.listForUser(userId),
      killSwitch: gateway.killSwitches.accountTripped(meta.accountId),
      wheel,
    };
  }

  override async alarm(): Promise<void> {
    const now = new Date();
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
    await gateway.reconcileSubmittingOrders(undefined, now);
    this.persist();
    await this.scheduleAlarm();
  }

  private async scheduleAlarm(): Promise<void> {
    const gateway = this.requireGateway();
    const meta = this.readMeta();
    let next: number | null = Date.now() + 60_000;
    if (meta) {
      for (const approval of gateway.approvals.listForUser(meta.userId)) {
        if (approval.status === "pending") {
          const ts = approval.expiresAt.getTime();
          if (next == null || ts < next) {
            next = ts;
          }
        }
      }
    }
    if (next != null) {
      await this.ctx.storage.setAlarm(Math.max(next, Date.now() + 1_000));
    }
  }
}

function reviveIntent(intent: OrderIntent): OrderIntent {
  const revived: OrderIntent = { ...intent };
  if (intent.quoteTimestamp) {
    revived.quoteTimestamp = new Date(intent.quoteTimestamp);
  } else if (intent.quoteTimestamp === null) {
    revived.quoteTimestamp = null;
  }
  return revived;
}

function reviveContext(context: RiskContext, nowIso: string): RiskContext {
  return { ...context, now: new Date(nowIso) };
}

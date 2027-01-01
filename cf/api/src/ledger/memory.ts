export class IllegalLedgerTransition extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IllegalLedgerTransition";
  }
}

const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  pending_approval: ["approved", "rejected", "expired"],
  approved: ["submitting", "rejected", "expired"],
  submitting: [
    "submitted",
    "failed",
    "accepted",
    "partially_filled",
    "filled",
    "canceled",
    "cancelled",
    "expired",
    "rejected",
  ],
  submitted: ["accepted", "partially_filled", "filled", "canceled", "cancelled", "expired", "rejected"],
  accepted: ["partially_filled", "filled", "canceled", "cancelled", "expired", "rejected"],
  partially_filled: ["filled", "canceled", "cancelled", "expired", "rejected"],
};

export function assertLedgerTransition(from: string, to: string): void {
  if (from === to) {
    return;
  }
  const allowed = ALLOWED_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new IllegalLedgerTransition(`illegal ledger transition ${from} -> ${to}`);
  }
}

export class DuplicateClientOrderId extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DuplicateClientOrderId";
  }
}

export interface LedgerEntry {
  clientOrderId: string;
  userId: string;
  accountId: string;
  symbol: string;
  intentType: string;
  qty: number;
  filledQty?: number;
  notional: number;
  limitPrice?: number | null;
  sentLimitPrice?: number | null;
  status: string;
  createdAt: Date;
  submittedAt?: Date | null;
  filledAt?: Date | null;
  brokerOrderId?: string | null;
  approvalId?: string | null;
  rejectReasons: string[];
  intentPayload?: Record<string, unknown> | null;
}

export class OrderLedger {
  private readonly entries = new Map<string, LedgerEntry>();

  private key(userId: string, clientOrderId: string): string {
    return `${userId}::${clientOrderId}`;
  }

  get(userId: string, clientOrderId: string): LedgerEntry | undefined {
    return this.entries.get(this.key(userId, clientOrderId));
  }

  listForUser(userId: string): LedgerEntry[] {
    return [...this.entries.values()].filter((entry) => entry.userId === userId);
  }

  listByStatus(status: string, userId?: string): LedgerEntry[] {
    return [...this.entries.values()].filter(
      (entry) =>
        entry.status === status && (userId == null || entry.userId === userId),
    );
  }

  reserve(entry: LedgerEntry): { entry: LedgerEntry; created: boolean } {
    const key = this.key(entry.userId, entry.clientOrderId);
    const existing = this.entries.get(key);
    if (existing) {
      if (
        existing.symbol !== entry.symbol ||
        existing.qty !== entry.qty ||
        existing.intentType !== entry.intentType ||
        existing.accountId !== entry.accountId
      ) {
        throw new DuplicateClientOrderId(
          `client_order_id ${entry.clientOrderId} already used with a different order payload`,
        );
      }
      return { entry: existing, created: false };
    }
    this.entries.set(key, entry);
    return { entry, created: true };
  }

  markSubmitted(
    userId: string,
    clientOrderId: string,
    brokerOrderId: string,
    submittedAt = new Date(),
  ): LedgerEntry {
    const entry = this.require(userId, clientOrderId);
    if (entry.status === "submitted") {
      return entry;
    }
    assertLedgerTransition(entry.status, "submitted");
    entry.status = "submitted";
    entry.brokerOrderId = brokerOrderId;
    entry.submittedAt = submittedAt;
    return entry;
  }

  markStatus(
    userId: string,
    clientOrderId: string,
    status: string,
    expectedFrom?: string,
    at?: Date,
  ): LedgerEntry {
    const entry = this.require(userId, clientOrderId);
    if (expectedFrom && entry.status !== expectedFrom) {
      throw new IllegalLedgerTransition(
        `expected ${expectedFrom} but ledger is ${entry.status}`,
      );
    }
    assertLedgerTransition(entry.status, status);
    entry.status = status;
    if (status === "filled") {
      entry.filledAt = at ?? new Date();
      entry.filledQty = entry.filledQty ?? entry.qty;
    }
    return entry;
  }

  private require(userId: string, clientOrderId: string): LedgerEntry {
    const entry = this.get(userId, clientOrderId);
    if (!entry) {
      throw new Error(`ledger entry not found: ${userId}/${clientOrderId}`);
    }
    return entry;
  }
}

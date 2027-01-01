import { DEFAULT_RISK_CONFIG, type RiskConfig } from "../risk/config";
import {
  approvalExpiresAt,
  getMarketCalendar,
  type MarketCalendar,
} from "../calendar/market";

export class ApprovalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApprovalError";
  }
}

export interface Approval {
  approvalId: string;
  userId: string;
  accountId: string;
  clientOrderId: string;
  createdAt: Date;
  expiresAt: Date;
  status: string;
  decidedAt?: Date | null;
  autoApproved: boolean;
}

export class ApprovalStore {
  private readonly approvals = new Map<string, Approval>();

  constructor(
    readonly config: RiskConfig = DEFAULT_RISK_CONFIG,
    private readonly calendar: MarketCalendar = getMarketCalendar(),
  ) {}

  create(input: {
    userId: string;
    accountId: string;
    clientOrderId: string;
    now?: Date;
  }): Approval {
    const created = input.now ?? new Date();
    const expiresAt = approvalExpiresAt(
      created,
      this.config.approvalTtlSeconds * 1000,
      this.calendar,
    );
    const approval: Approval = {
      approvalId: crypto.randomUUID(),
      userId: input.userId,
      accountId: input.accountId,
      clientOrderId: input.clientOrderId,
      createdAt: created,
      expiresAt,
      status: "pending",
      autoApproved: false,
    };
    if (expiresAt.getTime() <= created.getTime()) {
      approval.status = "expired";
    }
    this.approvals.set(approval.approvalId, approval);
    return approval;
  }

  get(approvalId: string): Approval | undefined {
    return this.approvals.get(approvalId);
  }

  load(approval: Approval): void {
    this.approvals.set(approval.approvalId, approval);
  }

  listForUser(userId: string): Approval[] {
    return [...this.approvals.values()].filter((row) => row.userId === userId);
  }

  refresh(approval: Approval, now = new Date()): Approval {
    if (
      approval.status === "pending" &&
      now.getTime() >= approval.expiresAt.getTime()
    ) {
      approval.status = "expired";
    }
    return approval;
  }

  approve(approvalId: string, userId: string, now = new Date()): Approval {
    const approval = this.requireOwned(approvalId, userId);
    this.refresh(approval, now);
    if (approval.status === "expired") {
      throw new ApprovalError("approval expired");
    }
    if (approval.status !== "pending") {
      throw new ApprovalError(`approval is ${approval.status}`);
    }
    approval.status = "approved";
    approval.decidedAt = now;
    return approval;
  }

  reject(approvalId: string, userId: string, now = new Date()): Approval {
    const approval = this.requireOwned(approvalId, userId);
    this.refresh(approval, now);
    if (approval.status !== "pending") {
      throw new ApprovalError(`approval is ${approval.status}`);
    }
    approval.status = "rejected";
    approval.decidedAt = now;
    return approval;
  }

  autoApprove(approval: Approval, now = new Date()): Approval {
    if (!this.config.autoApprove) {
      throw new ApprovalError("auto-approve is disabled");
    }
    return this.approve(approval.approvalId, approval.userId, now);
  }

  private requireOwned(approvalId: string, userId: string): Approval {
    const approval = this.approvals.get(approvalId);
    if (!approval || approval.userId !== userId) {
      throw new ApprovalError("approval not found");
    }
    return approval;
  }
}

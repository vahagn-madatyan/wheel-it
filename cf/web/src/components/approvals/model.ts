/** Where each approval stands, worked out from the approval, its ledger order and the clock. */
import { errorMessages } from "@/lib/api";
import { statusInfo } from "@/lib/labels";
import { underlyingOf } from "@/lib/occ";
import { CONTRACT_SIZE } from "@/lib/payoff";
import type { Approval, Order, Position } from "@/lib/types";
import { shareCostBasis } from "@/lib/wheel";

export type Action = "approve" | "reject";

export type Decision = { action: Action; approval: Approval } & (
  | { state: "submitting" }
  | { state: "done"; status: string }
  | { state: "failed"; error: unknown }
);

export type Fate =
  | "waiting"
  | "expired"
  /** Approved, still unsent, and the server keeps trying until the approval expires. */
  | "unsent"
  /** Approved, but the approval ran out before the server could send the order. */
  | "lapsed"
  | "sending"
  | "sent"
  /** It reached the ledger, then was canceled, rejected or expired there. */
  | "ended"
  | "rejected"
  | "unknown";

export interface Item {
  id: string;
  approval: Approval;
  order: Order | undefined;
  /** NaN when the server's time cannot be read. */
  expiresAt: number;
  fate: Fate;
}

/** The server's clock decides, even when this one still shows time left. */
export function refusedAsExpired(decision: Decision | undefined): boolean {
  return (
    decision?.state === "failed" &&
    errorMessages(decision.error).some((text) => /^approval (is )?expired/.test(text))
  );
}

function fateOf(
  approval: Approval,
  order: Order | undefined,
  decision: Decision | undefined,
  now: number,
  stale: boolean,
): Fate {
  const over = Date.parse(approval.expires_at) <= now;
  if (approval.status === "pending") {
    // Until the server's answer is in, running out of time does not mean nothing was sent.
    const unsettled = decision?.state === "submitting" || (stale && decision !== undefined);
    return refusedAsExpired(decision) || (over && !unsettled) ? "expired" : "waiting";
  }
  if (approval.status === "expired" || approval.status === "rejected") return approval.status;
  if (approval.status !== "approved" || !order) return "unknown";
  if (order.status === "approved") return over ? "lapsed" : "unsent";
  if (order.status === "submitting") return "sending";
  const { group } = statusInfo(order.status);
  return group === "working" || group === "filled" ? "sent" : "ended";
}

/** Soonest expiry first. Unreadable times go last. */
export function buildItems(
  approvals: Approval[],
  orders: Order[],
  decisions: Record<string, Decision>,
  now: number,
  /** The last refresh failed, so the approvals may not show the latest decision. */
  stale: boolean,
): Item[] {
  const ledger = new Map(orders.map((order) => [order.clientOrderId, order]));
  return approvals
    .map((approval) => {
      const id = approval.approval_id;
      const order = ledger.get(approval.client_order_id ?? "");
      return {
        id,
        approval,
        order,
        expiresAt: Date.parse(approval.expires_at),
        fate: fateOf(approval, order, decisions[id], now, stale),
      };
    })
    .sort((a, b) => (a.expiresAt || Infinity) - (b.expiresAt || Infinity));
}

export function isClosing(intent: string | null): boolean {
  return intent === "close_position" || intent === "liquidate";
}

/** Limit × 100 × contracts: money in for a sale, money out for a close. */
export function estimatedValue(item: Item): number | null {
  const { limit_price: limit } = item.approval;
  return limit == null || !item.order ? null : limit * CONTRACT_SIZE * item.order.qty;
}

/** Average cost of the shares behind a covered call, or the price a closing order's option sold at. */
export function entryPrice({ approval }: Item, positions: Position[] | undefined): number | null {
  if (!isClosing(approval.intent_type)) {
    return shareCostBasis(positions, underlyingOf(approval.symbol));
  }
  const held = positions?.find((row) => row.symbol === approval.symbol && Number(row.qty) < 0);
  const price = Number(held?.avgEntryPrice);
  return price > 0 ? price : null;
}

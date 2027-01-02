import { statusInfo } from "@/lib/labels";
import type { Approval, Order } from "@/lib/types";

/** Orders the ledger still counts as open at Alpaca. */
export function workingOrders(orders: Order[]): Order[] {
  return orders.filter((order) => statusInfo(order.status).group === "working");
}

/**
 * Orders approved but never sent. The server keeps trying these until the approval expires,
 * so resuming in time lets them through.
 */
export function heldOrders(orders: Order[], approvals: Approval[], now: number): Order[] {
  const live = new Set(
    approvals
      .filter((row) => row.status === "approved" && Date.parse(row.expires_at) > now)
      .map((row) => row.approval_id),
  );
  return orders.filter(
    (order) => order.status === "approved" && order.approvalId && live.has(order.approvalId),
  );
}

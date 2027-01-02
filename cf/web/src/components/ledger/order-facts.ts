/** What one ledger entry says about an order, in words that stay true for every status. */
import { dateTime, plural, quantity } from "@/lib/format";
import { actionLabel, statusInfo, type StatusInfo } from "@/lib/labels";
import { optionLabel, parseOcc } from "@/lib/occ";
import type { Order } from "@/lib/types";

export interface Filters {
  query: string;
  status: StatusInfo["group"] | "all";
}

export const NO_FILTERS: Filters = { query: "", status: "all" };

/** Raw symbol, readable contract (which includes the ticker) and action. */
export function searchText(order: Order): string {
  return [order.symbol, optionLabel(order.symbol), actionLabel(order.intentType)]
    .join(" ")
    .toLowerCase();
}

/** Every word has to appear, so “aapl call” finds “AAPL $200 Call”. */
export function matches(order: Order, text: string, { query, status }: Filters): boolean {
  if (status !== "all" && statusInfo(order.status).group !== status) return false;
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/** An order can reach Alpaca without a recorded time, when the first confirmation was lost. */
export function wasSent(order: Order): boolean {
  return Boolean(order.submittedAt || order.brokerOrderId) || order.sentLimitPrice != null;
}

export function unitOf(order: Order): "contract" | "share" {
  return parseOcc(order.symbol) ? "contract" : "share";
}

/** `1 of 3`. An order that was never sent has filled nothing; otherwise a missing count is unknown. */
export function filledOf(order: Order): string {
  const filled = order.filledQty ?? (wasSent(order) ? null : 0);
  return `${quantity(filled)} of ${quantity(order.qty)}`;
}

/**
 * `["Jun 12", "2:41 PM"]`. The list names its time zone once; a row from the other side of a
 * clock change names its own.
 */
export function listDateTime(iso: string, zone: string): string[] {
  return dateTime(iso)
    .replace(` ${zone}`, "")
    .split(/, (?=[^,]*$)/);
}

/**
 * One or two plain sentences on what the status means for this order.
 * `approvalEnds` is when its approval runs out, if that is known.
 */
export function statusMeaning(order: Order, approvalEnds: string | undefined, now: number): string {
  const unit = unitOf(order);
  const someFilled = (order.filledQty ?? 0) > 0;
  const progress = `${quantity(order.filledQty)} of ${plural(order.qty, unit)}`;
  const untilClosed = "until it fills, is canceled or the trading day ends";
  const refused = (order.rejectReasons ?? []).length > 0;
  switch (order.status) {
    case "pending_approval":
      return "This order is waiting for your decision. It is not sent until you approve it.";
    case "approved":
      if (approvalRanOut(order, approvalEnds, now)) {
        return `You approved this order, but the approval expired on ${dateTime(approvalEnds)} before it could be sent. It will not be sent.`;
      }
      return `You approved this order. The server keeps trying to send it until the approval expires${
        approvalEnds ? ` on ${dateTime(approvalEnds)}` : ""
      }.`;
    case "submitting":
      return "The server is sending this order and checking that Alpaca has it. It is never sent twice.";
    case "submitted":
    case "accepted":
      return `Alpaca has this order. It stays open ${untilClosed}.`;
    case "partially_filled":
      return `${progress} filled so far. The rest stays open ${untilClosed}.`;
    case "filled":
      return "Alpaca filled the whole order at the sent limit or better.";
    case "canceled":
    case "cancelled":
      return someFilled
        ? `Canceled after ${progress} filled. The rest will not fill.`
        : "This order was canceled before it filled.";
    case "expired":
      if (wasSent(order)) {
        return someFilled
          ? `The trading day ended with ${progress} filled. The rest will not fill.`
          : "The trading day ended before this order filled.";
      }
      return refused
        ? "This order was not sent."
        : "The approval expired, so this order was not sent.";
    case "rejected":
      if (wasSent(order)) return "Alpaca rejected this order after it was sent.";
      if (refused) return "The server refused this order, so it was not sent.";
      return order.approvalId
        ? "You rejected this order, so it was not sent."
        : "This order was rejected and not sent.";
    case "failed":
      return "This order did not go through.";
    default:
      return "The server reported this status without further details.";
  }
}

/** The server keeps the “approved” status after the approval runs out, but never sends it then. */
function approvalRanOut(order: Order, approvalEnds: string | undefined, now: number): boolean {
  return order.status === "approved" && approvalEnds != null && Date.parse(approvalEnds) <= now;
}

export interface Step {
  label: string;
  done: boolean;
  text: string;
}

/** Created, sent and filled, each with its time or the reason there is none. */
export function timeline(order: Order, approvalEnds: string | undefined, now: number): Step[] {
  const { group } = statusInfo(order.status);
  const open =
    (group === "approval" || group === "working") && !approvalRanOut(order, approvalEnds, now);
  const confirmed = wasSent(order) && order.status !== "submitting";

  let sent = open ? "Not sent yet" : "Not sent";
  if (order.submittedAt) sent = dateTime(order.submittedAt);
  else if (confirmed) sent = "Time not recorded";
  else if (wasSent(order)) sent = "Not confirmed yet";

  // The server records a fill date only once the whole order has filled.
  let filled = open ? "Not filled yet" : "Not filled";
  if (order.filledAt) filled = dateTime(order.filledAt);
  else if ((order.filledQty ?? 0) > 0 || order.status === "filled") {
    filled = open ? "No fill date yet" : "No fill date recorded";
  }

  return [
    { label: "Created", done: true, text: dateTime(order.createdAt) },
    { label: "Sent", done: confirmed, text: sent },
    { label: "Filled", done: order.status === "filled", text: filled },
  ];
}

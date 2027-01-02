import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { isExpired } from "@/components/positions/legs";
import { Button } from "@/components/ui/button";
import { Alert, FailureAlert } from "@/components/ui/feedback";
import { propose } from "@/lib/actions";
import { isUnclear } from "@/lib/api";
import { clock, money } from "@/lib/format";
import { statusInfo } from "@/lib/labels";
import { optionLabel, underlyingOf } from "@/lib/occ";
import { useResource } from "@/lib/resource";
import type { Approval, ApprovalsResponse, ProposalResult } from "@/lib/types";
import type { WheelRow } from "@/lib/wheel";

type Outcome =
  | { kind: "sending" }
  | { kind: "answered"; result: ProposalResult }
  | { kind: "failed"; error: unknown };

/** Everything one stock's row needs to show about closing its sold option. */
interface CloseOrder {
  outcome: Outcome | undefined;
  /** The close order that still needs a decision, if there is one. */
  waiting: Approval | undefined;
  /** The order proposed here ran out of time before it was approved. */
  expired: boolean;
  /** It expired by the clock, but the last refresh failed, so it may have been approved elsewhere. */
  unsure: boolean;
}

export interface CloseOrders {
  disabled: boolean;
  now: number;
  orderFor: (underlying: string) => CloseOrder;
  send: (underlying: string) => void;
}

export function useCloseOrders({ now, disabled }: { now: number; disabled: boolean }): CloseOrders {
  const approvals = useResource<ApprovalsResponse>("/api/approvals");
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  // A failed refresh keeps the last list, so an order that expired is not shown as waiting again.
  const list = approvals.data?.approvals ?? [];

  async function send(underlying: string) {
    const settle = (outcome: Outcome) =>
      setOutcomes((current) => ({ ...current, [underlying]: outcome }));
    settle({ kind: "sending" });
    try {
      settle({ kind: "answered", result: await propose(underlying, "close_position") });
    } catch (error) {
      settle({ kind: "failed", error });
    }
  }

  return {
    disabled,
    now,
    send: (underlying) => void send(underlying),
    orderFor: (underlying) => {
      const outcome = outcomes[underlying];
      const id = outcome?.kind === "answered" ? outcome.result.approval_id : null;
      const created = id ? list.find((row) => row.approval_id === id) : undefined;
      const open = (row: Approval) => row.status === "pending" && Date.parse(row.expires_at) > now;
      const decided = created?.status === "approved" || created?.status === "rejected";
      return {
        outcome: decided ? undefined : outcome,
        waiting: list.find(
          (row) =>
            open(row) &&
            row.intent_type === "close_position" &&
            underlyingOf(row.symbol) === underlying,
        ),
        expired: Boolean(created && !decided && !open(created)),
        unsure: approvals.error != null && created?.status === "pending",
      };
    },
  };
}

function justProposed({ outcome, expired }: CloseOrder): boolean {
  return outcome?.kind === "answered" && outcome.result.status === "pending_approval" && !expired;
}

function canPropose(row: WheelRow, now: number): boolean {
  return row.options.some((leg) => leg.qty < 0 && !isExpired(leg, now));
}

/** Propose close, or the way to the close order that is already waiting. */
export function CloseAction({ row, close }: { row: WheelRow; close: CloseOrders }) {
  const order = close.orderFor(row.underlying);
  if (justProposed(order)) return null;
  if (order.waiting) {
    return (
      <div>
        <Button asChild variant="outline" className="w-full">
          <Link href="/approvals" aria-label={`Review close order for ${row.underlying}`}>
            Review close order
          </Link>
        </Button>
        <p className="num mt-1 text-center text-caption text-muted-foreground">
          To approve · {clock(Date.parse(order.waiting.expires_at) - close.now)} left
        </p>
      </div>
    );
  }
  if (!canPropose(row, close.now)) return null;
  const sending = order.outcome?.kind === "sending";
  return (
    <Button
      variant="outline"
      className="w-full"
      data-testid={`propose-close-${row.underlying}`}
      aria-label={`${sending ? "Proposing" : "Propose"} close for ${row.underlying}`}
      pending={sending}
      disabled={close.disabled}
      onClick={() => close.send(row.underlying)}
    >
      {sending ? "Proposing" : "Propose close"}
    </Button>
  );
}

/** Text under a row: what closing does in unusual cases, and how the last press went. */
export function closeMessages(row: WheelRow, close: CloseOrders): ReactNode[] {
  const order = close.orderFor(row.underlying);
  const sold = row.options.filter((leg) => leg.qty < 0);
  const messages: ReactNode[] = [];
  if (sold.length > 0 && !canPropose(row, close.now)) {
    messages.push(
      <p key="expired">
        An expired option can no longer be bought back. It stays here until your broker removes it.
      </p>,
    );
  } else if (sold.length > 1) {
    messages.push(
      <p key="several">
        You sold {sold.length} different options on {row.underlying}. A close order covers one of
        them. The server picks which, and Approvals shows it before you decide.
      </p>,
    );
  }
  if (order.outcome && order.outcome.kind !== "sending") {
    messages.push(
      <FocusWhenLost key="result">
        <CloseResult order={order} outcome={order.outcome} />
      </FocusWhenLost>,
    );
  }
  return messages;
}

/** The pressed button was disabled while sending, which drops keyboard focus. Pick it up here. */
function FocusWhenLost({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={ref} tabIndex={-1} className="outline-none">
      {children}
    </div>
  );
}

function CloseResult({
  order: { waiting, expired, unsure },
  outcome,
}: {
  order: CloseOrder;
  outcome: Exclude<Outcome, { kind: "sending" }>;
}) {
  if (outcome.kind === "failed") {
    return !isUnclear(outcome.error) ? (
      <FailureAlert title="Close order refused" error={outcome.error} />
    ) : (
      <FailureAlert title="Could not confirm the close order" error={outcome.error}>
        <p className="mt-1">Check Approvals before you try again, in case it was created.</p>
      </FailureAlert>
    );
  }

  const { result } = outcome;
  if (result.status === "pending_approval" && expired) {
    return (
      <Alert title="Close order expired">
        {unsure
          ? "Check the ledger before you propose it again."
          : "It was not approved in time, so nothing was sent. You can propose it again."}
      </Alert>
    );
  }
  if (result.status === "pending_approval") {
    const limit = waiting?.limit_price ?? result.limit_price;
    return (
      <Alert
        tone="success"
        title="Close order proposed"
        action={
          <Button asChild variant="outline">
            <Link href="/approvals">Review in Approvals</Link>
          </Button>
        }
      >
        <span className="num">
          {waiting ? `Buys back ${optionLabel(waiting.symbol)}` : "Buys back the option"}
          {limit != null && ` at ${money(limit)} per share or less`}. Nothing is sent until you
          approve it.
        </span>
      </Alert>
    );
  }

  const status = statusInfo(result.status);
  if (status.group === "approval" || status.group === "working") {
    return (
      <Alert
        title="A close order already exists"
        action={
          <Button asChild variant="outline">
            <Link href="/ledger">Open ledger</Link>
          </Button>
        }
      >
        Its status is “{status.label}”. No second order was created.
      </Alert>
    );
  }
  // The server expires an approval at once when the market is closed.
  const closed = status.group === "expired";
  return (
    <FailureAlert
      title={closed ? "Close order expired" : "Close order refused"}
      reasons={result.reasons ?? []}
    >
      <p className="mt-1">
        Nothing was sent.{closed && " Propose it again while the market is open."}
      </p>
    </FailureAlert>
  );
}

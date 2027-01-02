"use client";

import { OctagonPause } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { OptionLabel } from "@/components/domain/contract";
import { useTradingState } from "@/components/shell/status";
import { Button } from "@/components/ui/button";
import { Alert, FailureAlert, ReasonList } from "@/components/ui/feedback";
import { propose } from "@/lib/actions";
import { errorMessages, isUnclear } from "@/lib/api";
import { money, timeOfDay } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import { explain, statusInfo } from "@/lib/labels";
import { useResource } from "@/lib/resource";
import type { Approval, ApprovalsResponse, KillSwitchResponse, ProposalResult } from "@/lib/types";
import { cn } from "@/lib/utils";

type Outcome =
  | { kind: "queued"; symbol: string; result: ProposalResult }
  | { kind: "refused"; symbol: string; title: string; reasons: string[]; next?: string }
  /** The request may have reached the server before the connection or the server failed. */
  | { kind: "unknown"; symbol: string; error: unknown };

const REFUSED = "The server refused this proposal";

/** A 200 is only a success when an approval is waiting; every other status queued nothing new. */
function outcomeOf(symbol: string, result: ProposalResult): Outcome {
  if (result.status === "pending_approval") return { kind: "queued", symbol, result };
  const reasons = result.reasons ?? [];
  if (result.status === "rejected") return { kind: "refused", symbol, title: REFUSED, reasons };
  if (result.status === "expired") {
    return {
      kind: "refused",
      symbol,
      title: "This proposal expired right away",
      reasons,
      next: "Nothing was sent. Propose it again while the market is open.",
    };
  }
  return {
    kind: "refused",
    symbol,
    title: "This order already exists",
    reasons,
    next: `Its status is “${statusInfo(result.status).label}”. No second order was created.`,
  };
}

export interface ProposalState {
  /** The stock whose proposal is being sent, if any. */
  pending: string | null;
  outcome: Outcome | null;
  submit: (symbol: string) => Promise<void>;
  clear: () => void;
}

/** One proposal at a time. Sends only the stock and the choice, and never retries. */
export function useProposal(choice: "sell_put" | "sell_call"): ProposalState {
  const [pending, setPending] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  async function submit(symbol: string) {
    setPending(symbol);
    setOutcome(null);
    try {
      setOutcome(outcomeOf(symbol, await propose(symbol, choice)));
    } catch (error) {
      setOutcome(
        isUnclear(error)
          ? { kind: "unknown", symbol, error }
          : { kind: "refused", symbol, title: REFUSED, reasons: errorMessages(error) },
      );
    } finally {
      setPending(null);
    }
  }
  return { pending, outcome, submit, clear: () => setOutcome(null) };
}

export function ProposeButton({
  symbol,
  choice,
  proposal,
  className,
}: {
  symbol: string;
  choice: "put" | "call";
  proposal: ProposalState;
  className?: string;
}) {
  const { state } = useTradingState();
  const sending = proposal.pending === symbol;
  const label = sending ? "Proposing" : choice === "put" ? "Propose put" : "Propose covered call";
  return (
    <Button
      data-testid={`propose-${choice}-${symbol}`}
      aria-label={`${label} for ${symbol}`}
      pending={sending}
      disabled={proposal.pending !== null || state === "unknown"}
      onClick={() => void proposal.submit(symbol)}
      className={className}
    >
      {label}
    </Button>
  );
}

/**
 * While trading is stopped the button stays usable, because the server is what refuses. While the
 * status is unknown the button is off, and this always says why.
 */
export function StoppedNote({
  answered = false,
  className,
}: {
  /** The server's answer to a proposal is shown here, so the warning is no longer needed. */
  answered?: boolean;
  className?: string;
}) {
  const { state } = useTradingState();
  const status = useResource<KillSwitchResponse>("/api/kill-switch");
  if (state === "unknown") {
    return (
      <div className={cn("text-secondary text-pretty", className)}>
        <p>Trading status is unavailable, so you can&apos;t propose yet.</p>
        <Button
          variant="outline"
          className="mt-2"
          pending={status.fetching}
          onClick={() => void status.reload()}
        >
          Check again
        </Button>
      </div>
    );
  }
  if (state !== "stopped" || answered) return null;
  return (
    <p className={cn("flex gap-2 text-secondary text-pretty", className)}>
      <OctagonPause aria-hidden className="mt-px size-4 shrink-0 stroke-2 text-loss" />
      Trading is stopped. Proposals will be refused.
    </p>
  );
}

/** What happened to the last proposal, shown next to the button that sent it. */
export function ProposalOutcome({
  symbol,
  proposal,
  className,
}: {
  symbol: string;
  proposal: ProposalState;
  className?: string;
}) {
  const { outcome } = proposal;
  if (outcome?.symbol !== symbol) return null;
  return <OutcomeAlert outcome={outcome} className={className} />;
}

function OutcomeAlert({ outcome, className }: { outcome: Outcome; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // On a phone the answer can land below the tab bar.
    ref.current?.scrollIntoView({ block: "nearest" });
    // The pressed button was disabled while sending, which drops keyboard focus.
    if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  }, []);
  const { approval, current } = useQueuedApproval(outcome);
  const now = useNow(1000);
  const shared = { ref, tabIndex: -1, className: cn("outline-none", className) };
  const approvalsLink = (
    <Button asChild variant="outline">
      <Link href="/approvals">Review in Approvals</Link>
    </Button>
  );
  if (outcome.kind === "queued") {
    const decided = approval?.status === "approved" || approval?.status === "rejected";
    if (decided) {
      return (
        <Alert
          {...shared}
          tone="info"
          data-testid="proposal-result"
          title="You already decided this proposal"
          action={
            <Button asChild variant="outline">
              <Link href="/ledger">View ledger</Link>
            </Button>
          }
        />
      );
    }
    if (approval && (approval.status !== "pending" || Date.parse(approval.expires_at) <= now)) {
      return (
        <Alert
          {...shared}
          tone="info"
          data-testid="proposal-result"
          title="This proposal expired"
        >
          {approval.status === "expired" || current
            ? "Nothing was sent. You can propose it again."
            : "Check the ledger before you propose it again."}
        </Alert>
      );
    }
    return (
      <Alert
        {...shared}
        tone="success"
        data-testid="proposal-result"
        title="Proposal ready for approval"
        action={approvalsLink}
      >
        <QueuedDetail result={outcome.result} approval={approval} />
      </Alert>
    );
  }
  if (outcome.kind === "unknown") {
    return (
      <Alert
        {...shared}
        tone="warning"
        data-testid="screen-error"
        title="No clear answer from the server"
        action={approvalsLink}
      >
        <ReasonList reasons={explain(errorMessages(outcome.error)).reasons} />
        <p className="mt-1">This may still be waiting in Approvals. Check there before you try again.</p>
      </Alert>
    );
  }
  return (
    <FailureAlert
      {...shared}
      data-testid="screen-error"
      title={outcome.title}
      reasons={outcome.reasons}
    >
      {outcome.next && <p className="mt-1">{outcome.next}</p>}
    </FailureAlert>
  );
}

/**
 * The approval a proposal created, as soon as the approvals list has it. A failed refresh keeps the
 * last one read, because a decision or an expiry cannot be undone. `current` is false then: it may
 * have been decided elsewhere since.
 */
function useQueuedApproval(outcome: Outcome): { approval: Approval | undefined; current: boolean } {
  const { data, error } = useResource<ApprovalsResponse>("/api/approvals");
  const id = outcome.kind === "queued" ? outcome.result.approval_id : undefined;
  return {
    approval: id ? data?.approvals.find((row) => row.approval_id === id) : undefined,
    current: error == null,
  };
}

/** Names the contract the server picked, when it is known. */
function QueuedDetail({
  result,
  approval,
}: {
  result: ProposalResult;
  approval: Approval | undefined;
}) {
  return (
    <p className="num">
      {approval?.symbol ? (
        <>
          The server picked{" "}
          <OptionLabel symbol={approval.symbol} className="font-medium text-foreground" />
        </>
      ) : (
        "The server picked the contract"
      )}
      {result.limit_price != null && ` with a ${money(result.limit_price)} limit`}.{" "}
      {approval
        ? `Approve or reject it by ${timeOfDay(approval.expires_at)}.`
        : "Nothing is sent until you approve it."}
    </p>
  );
}

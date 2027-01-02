import Link from "next/link";
import { useEffect, useRef, type ComponentProps } from "react";
import { refusedAsExpired, type Decision, type Fate } from "@/components/approvals/model";
import { Button } from "@/components/ui/button";
import { Alert, FailureAlert } from "@/components/ui/feedback";
import { statusInfo } from "@/lib/labels";
import { optionLabel } from "@/lib/occ";

interface Outcome {
  tone: NonNullable<ComponentProps<typeof Alert>["tone"]>;
  title: string;
  body?: string;
  /** The order may exist at the broker, so the ledger is the next place to look. */
  ledger?: boolean;
  /** The title says it all. Otherwise a failure also lists what the server said. */
  complete?: boolean;
}

export const EXPIRED = {
  tone: "danger",
  title: "This approval expired",
  body: "Nothing was sent. To try again, propose it again.",
  complete: true,
} satisfies Outcome;
const SENT: Outcome = {
  tone: "success",
  title: "Paper order sent",
  body: "It fills only at the limit price or better.",
  ledger: true,
  complete: true,
};
const REJECTED: Outcome = {
  tone: "info",
  title: "Paper order rejected",
  body: "Nothing was sent.",
  complete: true,
};
const UNCONFIRMED: Outcome = {
  tone: "warning",
  title: "Not confirmed by Alpaca yet",
  body: "The order may have been sent. The server keeps checking and will not send it twice.",
  ledger: true,
};
const UNKNOWN: Outcome = {
  tone: "warning",
  title: "The result is unknown",
  body: "Check the ledger to see whether the order was sent.",
  ledger: true,
};

/** What is true after an approve request failed, judged by what the server reports now. */
const APPROVE_FAILED: Record<Fate, Outcome> = {
  waiting: { tone: "danger", title: "Not approved", body: "Nothing was sent." },
  expired: { tone: "danger", title: "Not approved" },
  unsent: { tone: "danger", title: "Approved, but not sent" },
  lapsed: { tone: "danger", title: "Approved, but never sent", body: "The approval ran out." },
  sending: UNCONFIRMED,
  sent: SENT,
  ended: {
    tone: "warning",
    title: "This order is no longer active",
    body: "Check the ledger for what happened to it.",
    ledger: true,
    complete: true,
  },
  rejected: { tone: "danger", title: "Not approved", body: "Nothing was sent." },
  unknown: UNKNOWN,
};
const ALREADY_SENT: Outcome = { tone: "danger", title: "Not rejected", ledger: true };
const REJECT_FAILED: Record<Fate, Outcome> = {
  waiting: { tone: "danger", title: "Not rejected", body: "It is still waiting for your decision." },
  expired: { tone: "danger", title: "Not rejected" },
  unsent: { tone: "danger", title: "Not rejected" },
  lapsed: { tone: "danger", title: "Not rejected", body: "The approval ran out. Nothing was sent." },
  sending: ALREADY_SENT,
  sent: ALREADY_SENT,
  ended: ALREADY_SENT,
  rejected: REJECTED,
  unknown: UNKNOWN,
};

function outcomeOf(decision: Decision, fate: Fate): Outcome {
  if (decision.state === "failed") {
    if (refusedAsExpired(decision)) return EXPIRED;
    return (decision.action === "approve" ? APPROVE_FAILED : REJECT_FAILED)[fate];
  }
  if (decision.action === "reject") return REJECTED;
  const status = decision.state === "done" ? decision.status : "submitting";
  const { label, group } = statusInfo(status);
  const active = group === "working" || group === "filled";
  if (status !== "submitting" && !active) {
    return { tone: "warning", title: label, body: "Check the ledger for this order.", ledger: true };
  }
  // The ledger is re-read while this is open, so it can know more than the first answer did.
  if (fate === "sent" || fate === "ended") return APPROVE_FAILED[fate];
  return active ? SENT : UNCONFIRMED;
}

const seen = new WeakSet<Decision>();

/**
 * What came back from a decision. Takes focus once, because the button that had it is gone or
 * disabled. The alert can move later, when the server sends the order, and must not pull focus then.
 */
export function ResultAlert({
  decision,
  fate,
  named = false,
  className,
}: {
  decision: Decision;
  fate: Fate;
  /** Names the order. Used when the alert is not next to it. */
  named?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A copy inside an order that is not open has no box, and must not use up the one focus.
    if (seen.has(decision) || !ref.current?.offsetParent) return;
    seen.add(decision);
    ref.current.focus();
  }, [decision]);
  if (decision.state === "submitting") return null;

  const { tone, title, body, ledger, complete } = outcomeOf(decision, fate);
  const failed = decision.state === "failed";
  const problem = tone === "danger" || tone === "warning";
  const shared = {
    ref,
    tone,
    className,
    tabIndex: -1,
    title: named ? `${title}: ${optionLabel(decision.approval.symbol)}` : title,
    "data-testid": failed && problem ? "approval-error" : "approval-result",
  };
  const link = ledger && (
    <Button asChild variant="outline">
      <Link href="/ledger">View ledger</Link>
    </Button>
  );
  if (!failed || complete) {
    return (
      <Alert {...shared} action={link}>
        {body}
      </Alert>
    );
  }
  return (
    <FailureAlert {...shared} error={decision.error}>
      {body && <p className="mt-1">{body}</p>}
      {link && <div className="mt-3">{link}</div>}
    </FailureAlert>
  );
}

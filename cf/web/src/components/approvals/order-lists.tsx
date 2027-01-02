import { OctagonPause } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { Decision, Item } from "@/components/approvals/model";
import { ResultAlert } from "@/components/approvals/result-alert";
import { OptionLabel, TickerMonogram } from "@/components/domain/contract";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { clock, money, plural, shortWhen } from "@/lib/format";
import { actionLabel } from "@/lib/labels";
import { underlyingOf } from "@/lib/occ";
import { cn } from "@/lib/utils";

const URGENT_MS = 120_000;

/** Ticker, contract and one line of facts, with something on the right. */
function Summary({ item, note, children }: { item: Item; note?: ReactNode; children: ReactNode }) {
  const { approval } = item;
  return (
    <>
      <TickerMonogram ticker={underlyingOf(approval.symbol)} />
      <span className="min-w-0 flex-1">
        <OptionLabel symbol={approval.symbol} className="block text-body font-medium text-balance" />
        <span className="num mt-0.5 block text-secondary text-muted-foreground">
          {actionLabel(approval.intent_type)} · {money(approval.limit_price)}
          {note && <span className="mt-0.5 block">{note}</span>}
        </span>
      </span>
      <span className="num shrink-0 text-right text-secondary text-muted-foreground">{children}</span>
    </>
  );
}

function TimeLeft({ item, now }: { item: Item; now: number }) {
  if (item.fate === "expired" || item.expiresAt <= now) return "Expired";
  if (!Number.isFinite(item.expiresAt)) return "Expiry unknown";
  const left = item.expiresAt - now;
  return (
    <span className={cn(left < URGENT_MS && "font-semibold text-warning")}>{clock(left)} left</span>
  );
}

/** Desktop only: picks which order is open beside it. */
export function QueueList({
  items,
  selectedId,
  now,
  onSelect,
  className,
}: {
  items: Item[];
  selectedId: string | undefined;
  now: number;
  onSelect: (id: string) => void;
  className?: string;
}) {
  return (
    <Card aria-labelledby="queue" className={cn("overflow-hidden", className)}>
      <CardHeader
        id="queue"
        title={`${plural(items.filter((item) => item.fate !== "expired").length, "order")} to review`}
        description="Soonest to expire first."
      />
      <ul className="mt-4 divide-y divide-divider border-t border-divider">
        {items.map((item) => {
          const selected = item.id === selectedId;
          return (
            <li key={item.id}>
              <button
                type="button"
                aria-current={selected ? "true" : undefined}
                onClick={() => onSelect(item.id)}
                className={cn(
                  "flex min-h-12 w-full items-center gap-3 px-(--card-padding) py-1 text-left transition-colors duration-140 focus-visible:-outline-offset-2",
                  selected
                    ? "bg-primary-soft shadow-[inset_3px_0_0_var(--primary)]"
                    : "hover:bg-subtle",
                )}
              >
                <Summary item={item}>
                  <TimeLeft item={item} now={now} />
                </Summary>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** The server retries approved orders until their approval expires, unless trading is stopped. */
export function UnsentOrders({
  items,
  now,
  stopped,
  decisions,
}: {
  items: Item[];
  now: number;
  stopped: boolean;
  decisions: Record<string, Decision>;
}) {
  if (items.length === 0) return null;
  return (
    <Card aria-labelledby="unsent" data-testid="approved-unsent">
      <CardHeader
        id="unsent"
        title="Approved, not sent yet"
        description={
          stopped
            ? "Trading is stopped, so these will not be sent. If trading resumes before the time shown, the server may still send them."
            : "The server may still send these until the time shown, and they can no longer be rejected. Stop trading to prevent it."
        }
        action={
          <Button
            asChild
            variant={stopped ? "outline" : "danger-outline"}
            className="mt-1 w-full md:mt-0"
          >
            <Link href="/kill-switch">
              <OctagonPause aria-hidden />
              {stopped ? "Open kill switch" : "Stop trading"}
            </Link>
          </Button>
        }
        className="flex-col items-stretch md:flex-row md:items-start"
      />
      <ul className="mt-5 divide-y divide-divider border-t border-divider">
        {items.map((item) => (
          <li
            key={item.id}
            data-testid={`approval-${item.id}`}
            className="px-(--card-padding) py-3"
          >
            <div className="flex min-h-10 items-center gap-3">
              <Summary item={item}>
                <span className="block font-medium text-foreground">
                  Until {shortWhen(item.approval.expires_at)}
                </span>
                <TimeLeft item={item} now={now} />
              </Summary>
            </div>
            {decisions[item.id] && (
              <ResultAlert decision={decisions[item.id]!} fate={item.fate} className="mt-3" />
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function ExpiredOrders({ items, className }: { items: Item[]; className?: string }) {
  if (items.length === 0) return null;
  return (
    <Card aria-labelledby="expired" className={className}>
      <CardHeader
        id="expired"
        title="Recently expired"
        description="Nothing was sent for these."
      />
      <ul className="mt-2 divide-y divide-divider">
        {items.map((item) => (
          <li
            key={item.id}
            data-testid={`approval-${item.id}`}
            className="flex min-h-16 items-center gap-3 px-(--card-padding) py-3 lg:min-h-12 lg:py-1"
          >
            <Summary
              item={item}
              note={item.fate === "lapsed" && "You approved it, but it was not sent in time."}
            >
              <span className="sr-only">Expired </span>
              {shortWhen(item.approval.expires_at)}
            </Summary>
          </li>
        ))}
      </ul>
    </Card>
  );
}

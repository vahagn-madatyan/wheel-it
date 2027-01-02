import { TimerOff } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  estimatedValue,
  isClosing,
  refusedAsExpired,
  type Action,
  type Decision,
  type Item,
} from "@/components/approvals/model";
import { OrderPayoff } from "@/components/approvals/order-payoff";
import { EXPIRED, ResultAlert } from "@/components/approvals/result-alert";
import { CopyableId, OptionLabel, TickerMonogram } from "@/components/domain/contract";
import { CountdownRing } from "@/components/domain/rings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/collapsible";
import { Alert, ReasonList, Skeleton } from "@/components/ui/feedback";
import { dateTime, MISSING, money, plural } from "@/lib/format";
import { actionLabel, reasonText } from "@/lib/labels";
import { expirationText, formatExpiry, optionLabel, parseOcc, underlyingOf } from "@/lib/occ";
import { CONTRACT_SIZE } from "@/lib/payoff";
import { cn } from "@/lib/utils";

export function OrderCard({
  item,
  now,
  entryPrice,
  retryEntryPrice,
  quantityLoading,
  estimateLoading,
  decision,
  blocked,
  stale,
  submitting,
  foldable,
  defaultOpen,
  onDecide,
  onDismiss,
  className,
}: {
  item: Item;
  now: number;
  /** What the position behind this order was opened at. */
  entryPrice: number | null;
  /** Set when positions could not be read. */
  retryEntryPrice: (() => void) | undefined;
  quantityLoading: boolean;
  estimateLoading: boolean;
  decision: Decision | undefined;
  /** Why Approve is off, or null when it is on. */
  blocked: string | null;
  /** The last refresh failed, so this may no longer be what the server has. */
  stale: boolean;
  /** A decision is in flight, for this order or another one. */
  submitting: boolean;
  foldable: boolean;
  defaultOpen: boolean;
  onDecide: (action: Action) => void;
  onDismiss: () => void;
  className?: string;
}) {
  const { id, approval, order, expiresAt, fate } = item;
  const expired = fate === "expired";
  const reasons = (approval.reasons ?? []).map(reasonText);
  const created = Date.parse(approval.createdAt ?? "");
  return (
    <article
      data-testid={`approval-${id}`}
      aria-labelledby={`order-${id}`}
      className={cn("panel @container min-w-0", className)}
    >
      <header className="flex items-start gap-3 p-(--card-padding) @2xl:items-center">
        <TickerMonogram
          ticker={underlyingOf(approval.symbol)}
          className="mt-0.5 @2xl:mt-0 @2xl:size-11 @2xl:text-body"
        />
        <div className="min-w-0 flex-1">
          <h2 id={`order-${id}`} className="text-section text-balance">
            <OptionLabel symbol={approval.symbol} />
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <span className="text-secondary text-muted-foreground">
              {actionLabel(approval.intent_type)}
            </span>
            <Badge>Limit order</Badge>
          </div>
        </div>
        <CountdownRing
          data-testid="expiry-countdown"
          expiresAt={expiresAt}
          createdAt={Number.isFinite(created) ? created : null}
          now={expired ? expiresAt : now}
          // In the wide layout the ring lines up with the ticket column below it.
          className="@2xl:w-[247px] @2xl:flex-row @2xl:gap-3"
        />
      </header>
      <div className="grid border-t border-divider @2xl:grid-cols-[minmax(0,1fr)_296px]">
        <div className="p-(--card-padding) pt-1 @2xl:col-start-2 @2xl:row-start-1 @2xl:border-l @2xl:border-divider">
          <Facts item={item} quantityLoading={quantityLoading} />
          {reasons.length > 0 && (
            <div
              data-testid="approval-reasons"
              className="mt-2 text-secondary text-pretty text-muted-foreground"
            >
              <ReasonList reasons={reasons} />
            </div>
          )}
          {decision && <ResultAlert decision={decision} fate={stale ? "unknown" : fate} className="mt-3" />}
          {expired ? (
            <Expired
              closing={isClosing(approval.intent_type)}
              announced={refusedAsExpired(decision)}
              onDismiss={onDismiss}
            />
          ) : (
            <Decide
              id={id}
              contract={optionLabel(approval.symbol)}
              running={decision?.state === "submitting" ? decision.action : null}
              blocked={blocked}
              disabled={submitting || stale}
              onDecide={onDecide}
            />
          )}
        </div>
        <div className="min-w-0 border-t border-divider px-(--card-padding) py-1 md:pt-5 @2xl:col-start-1 @2xl:row-start-1 @2xl:border-t-0">
          <OrderPayoff
            symbol={approval.symbol}
            intentType={approval.intent_type}
            limitPrice={approval.limit_price}
            qty={order?.qty ?? null}
            entryPrice={entryPrice}
            loading={estimateLoading}
            retry={retryEntryPrice}
            foldable={foldable}
            defaultOpen={defaultOpen}
          />
          <Details item={item} className="border-t border-divider md:mt-4" />
        </div>
      </div>
    </article>
  );
}

function Facts({ item, quantityLoading }: { item: Item; quantityLoading: boolean }) {
  const { approval, order } = item;
  const closing = isClosing(approval.intent_type);
  const wait = <Skeleton className="h-5 w-20" />;
  return (
    <dl className="divide-y divide-divider">
      <Fact label="Limit price" hint="Per share, or better" value={money(approval.limit_price)} />
      <Fact
        label="Quantity"
        value={quantityLoading ? wait : order ? plural(order.qty, "contract") : MISSING}
      />
      <Fact
        label={closing ? "Estimated cost" : "Estimated premium"}
        hint="At the limit price"
        value={quantityLoading ? wait : money(estimatedValue(item))}
      />
      <Collateral item={item} wait={quantityLoading ? wait : null} />
    </dl>
  );
}

function Collateral({ item, wait }: { item: Item; wait: ReactNode }) {
  const { approval, order } = item;
  const contract = parseOcc(approval.symbol);
  if (isClosing(approval.intent_type)) return <Fact label="Collateral" value="None needed" />;
  if (wait || !order || !contract) return <Fact label="Collateral" value={wait ?? MISSING} />;
  const shares = order.qty * CONTRACT_SIZE;
  return contract.right === "put" ? (
    <Fact
      label="Collateral"
      hint={`Cash to buy ${plural(shares, "share")}`}
      value={money(contract.strike * shares)}
    />
  ) : (
    <Fact label="Collateral" hint={`${contract.underlying} you own`} value={plural(shares, "share")} />
  );
}

function Fact({ label, hint, value }: { label: string; hint?: ReactNode; value: ReactNode }) {
  return (
    <div className="flex min-h-13 items-center justify-between gap-4 py-2.5">
      <dt className="min-w-0 text-body text-muted-foreground">
        {label}
        {hint && <span className="block text-caption">{hint}</span>}
      </dt>
      <dd className="num shrink-0 text-right text-body font-semibold">{value}</dd>
    </div>
  );
}

function Decide({
  id,
  contract,
  running,
  blocked,
  disabled,
  onDecide,
}: {
  id: string;
  /** Several orders can be on one page, so each button says which one it decides. */
  contract: string;
  running: Action | null;
  blocked: string | null;
  disabled: boolean;
  onDecide: (action: Action) => void;
}) {
  const note = `blocked-${id}`;
  return (
    <div className="mt-3 grid gap-2">
      {blocked && (
        <p id={note} className="mb-1 text-secondary text-pretty text-muted-foreground">
          {blocked}
        </p>
      )}
      <Button
        size="lg"
        data-testid={`approve-${id}`}
        aria-label={`Approve paper order: ${contract}`}
        aria-describedby={blocked ? note : undefined}
        disabled={disabled || blocked !== null}
        pending={running === "approve"}
        onClick={() => onDecide("approve")}
      >
        Approve paper order
      </Button>
      <Button
        size="lg"
        variant="outline"
        data-testid={`reject-${id}`}
        aria-label={`Reject: ${contract}`}
        disabled={disabled}
        pending={running === "reject"}
        onClick={() => onDecide("reject")}
      >
        Reject
      </Button>
    </div>
  );
}

function Expired({
  closing,
  announced,
  onDismiss,
}: {
  closing: boolean;
  /** The result of a decision already says it expired. */
  announced: boolean;
  onDismiss: () => void;
}) {
  const next = closing
    ? { href: "/positions", label: "Open positions" }
    : { href: "/screener", label: "Open screener" };
  return (
    <div className="mt-3 grid gap-2">
      {!announced && (
        <Alert role="alert" icon={TimerOff} title={EXPIRED.title} className="mb-1 bg-subtle">
          {EXPIRED.body}
        </Alert>
      )}
      <Button asChild size="lg" variant="outline">
        <Link href={next.href}>{next.label}</Link>
      </Button>
      <Button size="lg" variant="ghost" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}

function Details({ item, className }: { item: Item; className?: string }) {
  const { approval } = item;
  const contract = parseOcc(approval.symbol);
  const rows = [
    ["Proposed", dateTime(approval.createdAt)],
    ["Approve by", dateTime(approval.expires_at)],
    contract && [
      "Option expires",
      `${formatExpiry(contract.expiry)} · ${expirationText(contract.expiry)}`,
    ],
  ].filter((row) => row !== null);
  return (
    <Disclosure label="Order details" className={className} contentClassName="pb-3">
      <dl className="space-y-2 pb-3 text-secondary">
        {rows.map(([term, value]) => (
          <div key={term} className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="num text-right">{value}</dd>
          </div>
        ))}
      </dl>
      {approval.symbol && <CopyableId label="Contract symbol" value={approval.symbol} />}
      <CopyableId label="Approval ID" value={item.id} />
    </Disclosure>
  );
}

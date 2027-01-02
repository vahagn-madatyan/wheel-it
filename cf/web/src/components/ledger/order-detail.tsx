"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { CopyableId, OptionLabel } from "@/components/domain/contract";
import {
  filledOf,
  statusMeaning,
  timeline,
  unitOf,
  wasSent,
  type Step,
} from "@/components/ledger/order-facts";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ReasonList } from "@/components/ui/feedback";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { money, plural } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import { actionLabel, explain } from "@/lib/labels";
import { CONTRACT_SIZE } from "@/lib/payoff";
import { estimatedPremium } from "@/lib/premium";
import { useResource } from "@/lib/resource";
import type { ApprovalsResponse, Order } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Everything the ledger knows about one order. Reading only; decisions happen in Approvals. */
export function OrderDetail({
  order,
  open,
  onOpenChange,
  returnFocus,
}: {
  order: Order;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        title={<OptionLabel symbol={order.symbol} />}
        description={actionLabel(order.intentType)}
        data-testid="ledger-detail"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        footer={
          order.status === "pending_approval" ? (
            <Button asChild className="w-full">
              <Link href="/approvals">Review in Approvals</Link>
            </Button>
          ) : undefined
        }
      >
        <DetailBody order={order} />
      </SheetContent>
    </Sheet>
  );
}

/** Separate so the clock only runs while the sheet is open. */
function DetailBody({ order }: { order: Order }) {
  const approvals = useResource<ApprovalsResponse>("/api/approvals");
  const now = useNow(1000);
  const approval = approvals.error
    ? undefined
    : approvals.data?.approvals.find((row) => row.approval_id === order.approvalId);
  const approvalEnds = approval?.expires_at;
  return (
    <>
      <StatusNote order={order} meaning={statusMeaning(order, approvalEnds, now)} />
      <Section title="Timeline">
        <Timeline steps={timeline(order, approvalEnds, now)} />
      </Section>
      <Section title="Price and quantity">
        <Amounts order={order} />
      </Section>
      <Section title="Identifiers">
        <div className="divide-y divide-divider">
          {(
            [
              ["Contract symbol", order.symbol],
              ["Client order ID", order.clientOrderId],
              ["Alpaca order ID", order.brokerOrderId],
              ["Approval ID", order.approvalId],
            ] as const
          ).map(
            ([label, value]) =>
              value && <CopyableId key={label} label={label} value={value} className="py-2" />,
          )}
        </div>
      </Section>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="mb-1 text-body font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function StatusNote({ order, meaning }: { order: Order; meaning: string }) {
  const { reasons } = explain(order.rejectReasons ?? []);
  return (
    <div className="rounded-[12px] border border-divider bg-card p-4">
      <StatusBadge status={order.status} />
      <p className="mt-2 text-body text-pretty">{meaning}</p>
      <ReasonList reasons={reasons} className="mt-2 text-body text-muted-foreground" />
    </div>
  );
}

function Timeline({ steps }: { steps: Step[] }) {
  return (
    <ol>
      {steps.map(({ label, done, text }, index) => (
        <li key={label} className="relative flex min-h-11 items-center gap-3">
          {index < steps.length - 1 && (
            <span aria-hidden className="absolute top-1/2 left-[5px] h-full w-0.5 bg-divider" />
          )}
          <span
            aria-hidden
            className={cn(
              "relative size-3 shrink-0 rounded-full border-2",
              done ? "border-data bg-data" : "border-input bg-raised",
            )}
          />
          <span className="text-body">{label}</span>
          <span
            className={cn(
              "num ml-auto text-right text-body",
              done ? "font-medium" : "text-muted-foreground",
            )}
          >
            {text}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Amounts({ order }: { order: Order }) {
  const sale = order.intentType === "sell_put" || order.intentType === "sell_call";
  const sent = wasSent(order);
  const premium = estimatedPremium(order);
  const unit = unitOf(order);
  const rows = [
    { label: "Quantity", value: plural(order.qty, unit) },
    { label: "Filled", value: filledOf(order) },
    {
      label: sent || order.status === "approved" ? "Approved limit" : "Proposed limit",
      value: money(order.limitPrice),
      hint:
        order.limitPrice == null
          ? "No limit was set."
          : `The ${sale ? "lowest" : "highest"} price per share.`,
    },
  ];
  if (sent) {
    rows.push({
      label: "Sent limit",
      value: money(order.sentLimitPrice),
      hint: sale
        ? "The bid when it was sent, never below the approved limit."
        : "The ask when it was sent, never above the approved limit.",
    });
  }
  if (premium != null) {
    rows.push({
      label: "Estimated premium",
      value: money(premium),
      hint: `${plural(order.filledQty ?? 0, unit)} × ${CONTRACT_SIZE} × ${money(order.sentLimitPrice ?? order.limitPrice)}. The actual fill price is not available.`,
    });
  }
  return (
    <dl className="divide-y divide-divider">
      {rows.map(({ label, value, hint }) => (
        <div
          key={label}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-6 py-2.5"
        >
          <dt className="text-body">{label}</dt>
          <dd className="num text-right text-body font-semibold">{value}</dd>
          {hint && <dd className="num text-secondary text-pretty text-muted-foreground">{hint}</dd>}
        </div>
      ))}
    </dl>
  );
}

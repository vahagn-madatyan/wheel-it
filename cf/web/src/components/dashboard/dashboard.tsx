"use client";

import { ClipboardCheck, ScanSearch, ScrollText } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { SetupChecklist } from "@/components/dashboard/setup-checklist";
import { CapitalGauge } from "@/components/domain/capital-gauge";
import { OptionLabel, TickerMonogram } from "@/components/domain/contract";
import { OrderSummary } from "@/components/domain/order-row";
import { WheelStage, WheelTrack } from "@/components/domain/wheel";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Stat } from "@/components/ui/card";
import {
  Alert,
  EmptyState,
  FailureAlert,
  Loading,
  Skeleton,
  SkeletonRows,
} from "@/components/ui/feedback";
import { clock, MISSING, money, plural, quantity, shortWhen } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import { actionLabel } from "@/lib/labels";
import { expirationText, optionLabel, underlyingOf } from "@/lib/occ";
import { usePolling, useResource, type Resource } from "@/lib/resource";
import type {
  Account,
  Approval,
  ApprovalsResponse,
  OrdersResponse,
  PositionsResponse,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { mergePositions, type WheelRow } from "@/lib/wheel";

/** The shell already polls approvals. Without these, old money values would sit beside them. */
const POLL = ["/api/account", "/api/positions", "/api/orders"] as const;

export function Dashboard() {
  const account = useResource<Account>("/api/account");
  usePolling(POLL, 30_000);
  return (
    <div data-testid="dashboard">
      <h1 className="sr-only">Dashboard</h1>
      <OverBudget account={account} />
      <SetupChecklist account={account} />
      <div className="grid gap-6 lg:grid-cols-12 lg:grid-rows-[auto_1fr] lg:gap-8">
        <Hero account={account} className="lg:col-span-8" />
        <div className="grid min-w-0 content-start gap-6 lg:col-span-4 lg:col-start-9 lg:row-span-2 lg:row-start-1 lg:gap-8">
          <CapitalPanel account={account} />
          <ApprovalsPanel />
        </div>
        <div className="grid min-w-0 content-start gap-6 lg:col-span-8 lg:gap-8">
          <PositionsPanel />
          <ActivityPanel />
        </div>
      </div>
    </div>
  );
}

/** Account values are only shown when the latest read worked. */
function current(account: Resource<Account>): Account | null {
  return account.error ? null : (account.data ?? null);
}

function OverBudget({ account }: { account: Resource<Account> }) {
  const data = current(account);
  if (!data?.budget_confirmed || data.budget == null || !(data.capital_at_risk > data.budget)) {
    return null;
  }
  return (
    <Alert
      tone="danger"
      data-testid="exposure-warning"
      className="mb-6 lg:mb-8"
      title={
        <span className="num">
          {money(data.capital_at_risk - data.budget)} over your {money(data.budget)} budget
        </span>
      }
      action={
        <Button asChild variant="outline">
          <Link href="/positions">Review positions</Link>
        </Button>
      }
    >
      This does not stop new orders. Your budget limits what new orders can commit, not what you
      already hold.
    </Alert>
  );
}

function Hero({ account, className }: { account: Resource<Account>; className?: string }) {
  const data = current(account);
  return (
    <section aria-labelledby="portfolio" className={cn("hero-panel min-w-0", className)}>
      <div className="flex flex-col gap-6 lg:flex-row lg:flex-wrap lg:items-start lg:justify-between">
        <div>
          <h2 id="portfolio" className="text-body text-muted-foreground">
            Portfolio value
          </h2>
          {account.loading ? (
            <Loading label="Loading account values">
              <Skeleton className="mt-1 h-11 w-56 lg:h-13 lg:w-72" />
            </Loading>
          ) : (
            <p className="num mt-1 text-hero" data-testid="portfolio-value">
              {money(data?.portfolio_value)}
            </p>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-4 lg:flex lg:gap-10 lg:pt-0.5">
          {(
            [
              ["Cash", data?.cash],
              ["Buying power", data?.buying_power],
            ] as const
          ).map(([label, value]) => (
            <Stat
              key={label}
              label={label}
              value={account.loading ? <Skeleton className="h-7 w-28" /> : money(value)}
              valueClassName="text-stat"
            />
          ))}
        </dl>
      </div>
      {account.error ? (
        <FailureAlert
          className="mt-5"
          tone="warning"
          title="Account values are unavailable"
          error={account.error}
          otherwiseFix={{ href: "/settings#alpaca", label: "Check paper keys" }}
          retry={account.reload}
          retrying={account.fetching}
        />
      ) : (
        <HistoryPlaceholder />
      )}
    </section>
  );
}

/** The API returns only current values, so there is no line to draw yet. */
function HistoryPlaceholder() {
  return (
    <div className="mt-6 flex items-center gap-3 text-secondary text-muted-foreground">
      <span aria-hidden className="h-0 flex-1 border-t border-dashed border-input" />
      History not available yet
      <span aria-hidden className="h-0 flex-1 border-t border-dashed border-input" />
    </div>
  );
}

function CapitalPanel({ account }: { account: Resource<Account> }) {
  const data = current(account);
  let body: ReactNode;
  if (account.loading) {
    body = (
      <Loading label="Loading capital at risk">
        <Skeleton className="h-7 w-20" />
        <Skeleton className="mt-2 h-3 w-full" />
        <div className="mt-5 space-y-4">
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-5 w-full" />
          ))}
        </div>
      </Loading>
    );
  } else if (!data) {
    body = (
      <>
        <p className="text-stat">{MISSING}</p>
        <p className="mt-1 text-body text-muted-foreground">
          This needs your account values, which are unavailable right now.
        </p>
      </>
    );
  } else if (!data.budget_confirmed || data.budget == null) {
    body = (
      <>
        <dl>
          <Stat label="At risk now" value={money(data.capital_at_risk)} valueClassName="text-stat" />
        </dl>
        <p className="mt-3 text-body text-pretty text-muted-foreground">
          Confirm a budget to see how much of it is in use. Screening and trading stay off until then.
        </p>
        <Button asChild className="mt-4 w-full">
          <Link href="/settings#budget">Confirm budget</Link>
        </Button>
      </>
    );
  } else {
    body = <CapitalGauge atRisk={data.capital_at_risk} budget={data.budget} />;
  }
  return (
    <Card aria-labelledby="capital">
      <CardHeader id="capital" title="Capital at risk" />
      <CardBody>
        {body}
      </CardBody>
    </Card>
  );
}

function PanelLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Button asChild variant="link" className="-mr-3 px-3">
      <Link href={href}>{children}</Link>
    </Button>
  );
}

function ApprovalsPanel() {
  const approvals = useResource<ApprovalsResponse>("/api/approvals");
  const now = useNow(1000);
  const pending = (approvals.data?.approvals ?? [])
    .filter((row) => row.status === "pending" && Date.parse(row.expires_at) > now)
    .sort((a, b) => Date.parse(a.expires_at) - Date.parse(b.expires_at));
  return (
    <Card aria-labelledby="pending">
      <CardHeader
        id="pending"
        title="Pending approvals"
        action={pending.length > 0 ? <PanelLink href="/approvals">Review</PanelLink> : undefined}
      />
      {approvals.loading ? (
        <Loading label="Loading approvals">
          <SkeletonRows rows={2} className="mt-2" />
        </Loading>
      ) : approvals.error ? (
        <PanelFailure title="Approvals are unavailable" resource={approvals} />
      ) : pending.length === 0 ? (
        <div className="flex items-start gap-3 p-(--card-padding) pt-3 text-body text-muted-foreground">
          <ClipboardCheck aria-hidden className="mt-0.5 size-5 shrink-0 stroke-[1.75]" />
          <p>Nothing is waiting for you.</p>
        </div>
      ) : (
        <ul className="mt-2 divide-y divide-divider lg:pb-2">
          {pending.slice(0, 3).map((row) => (
            <PendingRow key={row.approval_id} row={row} now={now} />
          ))}
          {pending.length > 3 && (
            <li className="px-(--card-padding) py-3 text-secondary text-muted-foreground">
              {plural(pending.length - 3, "more order")} waiting
            </li>
          )}
        </ul>
      )}
    </Card>
  );
}

function PendingRow({ row, now }: { row: Approval; now: number }) {
  const left = Date.parse(row.expires_at) - now;
  return (
    <li className="flex min-h-16 items-center gap-3 px-(--card-padding) py-3 lg:min-h-12 lg:py-1">
      <TickerMonogram ticker={underlyingOf(row.symbol)} />
      <div className="min-w-0 flex-1">
        <OptionLabel symbol={row.symbol} className="block text-body font-medium text-balance" />
        <div className="num mt-0.5 flex flex-wrap justify-between gap-x-3 text-secondary text-muted-foreground">
          <span>
            {actionLabel(row.intent_type)} · {money(row.limit_price)}
          </span>
          <span className={cn(left < 120_000 && "font-semibold text-warning")}>
            {clock(left)} left
          </span>
        </div>
      </div>
    </li>
  );
}

function holding(row: WheelRow): string {
  const parts: string[] = [];
  if (row.shares) parts.push(plural(row.shares.qty, "share"));
  for (const leg of row.options) {
    const label = optionLabel(leg.symbol).replace(`${row.underlying} `, "");
    parts.push(Math.abs(leg.qty) === 1 ? label : `${quantity(Math.abs(leg.qty))} × ${label}`);
  }
  return parts.join(", ");
}

function PositionsPanel() {
  const positions = useResource<PositionsResponse>("/api/positions");
  const rows = mergePositions(positions.data?.positions ?? [], positions.data?.wheel_state ?? {});
  const counts = { put: 0, shares: 0, call: 0 };
  for (const row of rows) if (row.stage && row.stage !== "cash") counts[row.stage] += 1;
  return (
    <Card aria-labelledby="wheel">
      <CardHeader
        id="wheel"
        title="Active wheel"
        action={rows.length > 0 ? <PanelLink href="/positions">All positions</PanelLink> : undefined}
      />
      {positions.loading ? (
        <Loading label="Loading positions">
          <SkeletonRows rows={3} className="mt-2" />
        </Loading>
      ) : positions.error ? (
        <PanelFailure title="Positions are unavailable" resource={positions} />
      ) : rows.length === 0 ? (
        <EmptyState
          level={3}
          icon={ScanSearch}
          title="No open positions"
          action={
            <Button asChild variant="outline">
              <Link href="/screener">Screen stocks</Link>
            </Button>
          }
          className="py-10"
        >
          The wheel starts with a cash-secured put. Screen stocks to find one.
        </EmptyState>
      ) : (
        <>
          <WheelTrack counts={counts} className="mt-3 border-y border-divider" />
          <ul className="divide-y divide-divider lg:pb-2">
            {rows.slice(0, 6).map((row) => {
              const expiry = row.options[0]?.contract?.expiry;
              return (
                <li
                  key={row.underlying}
                  className="flex min-h-16 items-center gap-3 px-(--card-padding) py-3 lg:min-h-12 lg:py-1"
                >
                  <TickerMonogram ticker={row.underlying} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-body font-medium">{row.underlying}</span>
                      <WheelStage stage={row.stage} />
                    </div>
                    <div className="num mt-0.5 flex items-baseline justify-between gap-3 text-secondary text-muted-foreground">
                      <span className="min-w-0 text-pretty">{holding(row)}</span>
                      {expiry && <span className="shrink-0">{expirationText(expiry)}</span>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}

function ActivityPanel() {
  const orders = useResource<OrdersResponse>("/api/orders");
  const recent = [...(orders.data?.orders ?? [])]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 5);
  return (
    <Card aria-labelledby="activity">
      <CardHeader
        id="activity"
        title="Recent activity"
        action={recent.length > 0 ? <PanelLink href="/ledger">View ledger</PanelLink> : undefined}
      />
      {orders.loading ? (
        <Loading label="Loading recent orders">
          <SkeletonRows rows={4} className="mt-2" />
        </Loading>
      ) : orders.error ? (
        <PanelFailure title="Recent orders are unavailable" resource={orders} />
      ) : recent.length === 0 ? (
        <div className="flex items-start gap-3 p-(--card-padding) pt-3 text-body text-muted-foreground">
          <ScrollText aria-hidden className="mt-0.5 size-5 shrink-0 stroke-[1.75]" />
          <p>Orders appear here after you propose a trade.</p>
        </div>
      ) : (
        <ul className="mt-2 divide-y divide-divider lg:pb-2">
          {recent.map((order) => (
            <li
              key={order.clientOrderId}
              className="flex min-h-16 items-center gap-3 px-(--card-padding) py-3 lg:min-h-12 lg:py-1"
            >
              <OrderSummary order={order} when={shortWhen(order.createdAt)} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The hero and checklist already link to the fix, so panels only offer a retry. */
function PanelFailure({ title, resource }: { title: string; resource: Resource<unknown> }) {
  return (
    <CardBody className="pt-4">
      <FailureAlert
        tone="warning"
        title={title}
        error={resource.error}
        hideFix
        retry={resource.reload}
        retrying={resource.fetching}
      />
    </CardBody>
  );
}

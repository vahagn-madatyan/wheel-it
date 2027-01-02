"use client";

import { ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { buildItems, entryPrice, isClosing, type Item } from "@/components/approvals/model";
import { OrderCard } from "@/components/approvals/order-card";
import { ExpiredOrders, QueueList, UnsentOrders } from "@/components/approvals/order-lists";
import { ResultAlert } from "@/components/approvals/result-alert";
import { useDecisions } from "@/components/approvals/use-decisions";
import { PageHeader } from "@/components/domain/page-header";
import { useTradingState } from "@/components/shell/status";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, FailureAlert, Loading, Skeleton, SkeletonRows } from "@/components/ui/feedback";
import { useNow } from "@/lib/hooks";
import { refresh, usePolling, useResource, type Resource } from "@/lib/resource";
import type {
  Approval,
  ApprovalsResponse,
  KillSwitchResponse,
  OrdersResponse,
  PositionsResponse,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const ORDERS = ["/api/orders"] as const;
const RECENT_MS = 24 * 3_600_000;

export function Approvals() {
  const approvals = useResource<ApprovalsResponse>("/api/approvals");
  const orders = useResource<OrdersResponse>("/api/orders");
  const trading = useTradingState();
  const waiting =
    approvals.loading || (approvals.data && (orders.loading || trading.state === "loading"));
  return (
    <div data-testid="approvals">
      <PageHeader
        title="Approvals"
        description="Review each paper order. Nothing is sent until you decide."
      />
      {waiting ? (
        <ApprovalsSkeleton />
      ) : (
        <div className="grid gap-6 lg:gap-8">
          {approvals.error != null && (
            <FailureAlert
              title={approvals.data ? "Approvals could not be refreshed" : "Approvals are unavailable"}
              error={approvals.error}
              retry={approvals.reload}
              retrying={approvals.fetching}
            >
              {approvals.data && (
                <p className="mt-1">What you see may be out of date, so you can&apos;t decide yet.</p>
              )}
            </FailureAlert>
          )}
          {approvals.data && (
            <Board
              approvals={approvals.data.approvals}
              stale={approvals.error != null}
              orders={orders}
            />
          )}
        </div>
      )}
    </div>
  );
}

function Board({
  approvals,
  stale,
  orders,
}: {
  approvals: Approval[];
  stale: boolean;
  orders: Resource<OrdersResponse>;
}) {
  const positions = useResource<PositionsResponse>("/api/positions");
  const trading = useTradingState();
  const now = useNow(1000);
  const decisions = useDecisions();
  const [openedAt] = useState(() => Date.now());
  const [dismissed, setDismissed] = useState<string[]>([]);
  // A decision made just before leaving the page opens again, with its answer.
  const [selectedId, setSelectedId] = useState(() => decisions.latest?.approval.approval_id);
  const orderArea = useRef<HTMLDivElement>(null);

  const ledger = orders.error ? [] : (orders.data?.orders ?? []);
  const items = buildItems(approvals, ledger, decisions.byId, now, stale);
  const queue = items.filter((item) => {
    const state = decisions.byId[item.id]?.state;
    if (state === "submitting") return true;
    if (state === "done") return false;
    // An order that runs out while the page is open stays where it was until it is dismissed.
    const held = item.fate === "expired" && item.expiresAt > openedAt && !dismissed.includes(item.id);
    return item.fate === "waiting" || held;
  });
  const unsent = items.filter((item) => item.fate === "unsent" && !queue.includes(item));
  const gone = items
    .filter((item) => item.fate === "expired" || item.fate === "lapsed")
    .filter((item) => !queue.includes(item) && now - item.expiresAt < RECENT_MS)
    .reverse()
    .slice(0, 5);

  // The open order only changes when it leaves the queue, not when polling adds a sooner one.
  const selected =
    queue.find((item) => item.id === selectedId) ??
    queue.find((item) => item.fate === "waiting") ??
    queue[0];
  if (selected && selected.id !== selectedId) setSelectedId(selected.id);

  // Orders are not part of the shell's polling. Watch closely while the server may still send one.
  usePolling(ORDERS, unsent.length > 0 ? 5_000 : 30_000);
  const unmatched = orders.error
    ? ""
    : queue.flatMap((item) => (item.order ? [] : [item.id])).join();
  useEffect(() => {
    if (unmatched) void refresh("/api/orders");
  }, [unmatched]);

  function dismiss(id: string) {
    setDismissed((ids) => [...ids, id]);
    orderArea.current?.focus();
  }

  const { latest } = decisions;
  const latestItem = items.find((item) => item.approval.approval_id === latest?.approval.approval_id);
  // Wide screens show one order at a time, so an answer about another one goes to the top.
  const behind = latestItem && queue.includes(latestItem) && latestItem !== selected;
  const latestElsewhere =
    latestItem &&
    !behind &&
    (queue.includes(latestItem) || unsent.includes(latestItem) || dismissed.includes(latestItem.id));
  // A failed refresh must not turn an order known to be dead back into "sent".
  const lastKnown = buildItems(approvals, orders.data?.orders ?? [], decisions.byId, now, stale).find(
    (item) => item.id === latest?.approval.approval_id,
  )?.fate;
  const latestFate =
    lastKnown === "sent" || lastKnown === "ended"
      ? lastKnown
      : stale
        ? "unknown"
        : (latestItem?.fate ?? "unknown");
  const split = queue.length > 1;

  return (
    <>
      {latest && !latestElsewhere && (
        <ResultAlert
          named
          decision={latest}
          fate={latestFate}
          className={cn(behind && "max-lg:hidden")}
        />
      )}
      {!stale && <MissingData orders={orders} tradingUnknown={trading.state === "unknown"} />}
      <UnsentOrders
        items={unsent}
        now={now}
        stopped={trading.state === "stopped"}
        decisions={decisions.byId}
      />
      <div
        ref={orderArea}
        tabIndex={-1}
        className={cn(
          "grid gap-6 outline-none lg:gap-8",
          split &&
            "lg:grid-cols-[300px_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start xl:grid-cols-[360px_minmax(0,1fr)]",
        )}
      >
        {split && (
          <QueueList
            items={queue}
            selectedId={selected?.id}
            now={now}
            onSelect={setSelectedId}
            className="hidden lg:block"
          />
        )}
        {queue.length === 0 ? (
          !stale && <NothingPending />
        ) : (
          <div className={cn("grid min-w-0 gap-6", split && "lg:col-start-2 lg:row-span-2 lg:row-start-1")}>
            {queue.map((item, index) => {
              const { intent_type: intent } = item.approval;
              const needsEntryPrice = intent === "sell_call" || isClosing(intent);
              const quantityLoading = !item.order && orders.fetching;
              return (
                <OrderCard
                  key={item.id}
                  item={item}
                  now={now}
                  entryPrice={positions.error ? null : entryPrice(item, positions.data?.positions)}
                  retryEntryPrice={positions.error ? positions.reload : undefined}
                  quantityLoading={quantityLoading}
                  estimateLoading={quantityLoading || (needsEntryPrice && positions.loading)}
                  decision={decisions.byId[item.id]}
                  blocked={whyBlocked(item, {
                    stale,
                    otherDecision: decisions.submitting && decisions.byId[item.id]?.state !== "submitting",
                    trading: trading.state,
                    quantityLoading,
                    ordersFailed: orders.error != null,
                  })}
                  stale={stale}
                  submitting={decisions.submitting}
                  foldable={split}
                  defaultOpen={index === 0}
                  onDecide={(action) => void decisions.decide(item.approval, action)}
                  onDismiss={() => dismiss(item.id)}
                  className={cn(item.id !== selected?.id && "lg:hidden")}
                />
              );
            })}
          </div>
        )}
        <ExpiredOrders items={gone} className={cn(split && "lg:col-start-1 lg:row-start-2")} />
      </div>
    </>
  );
}

/**
 * Approving while trading is stopped would not send the order now, but the server would send it
 * if trading resumed in time. So Approve is off unless trading is known to be on.
 */
function whyBlocked(
  item: Item,
  state: {
    stale: boolean;
    otherDecision: boolean;
    trading: ReturnType<typeof useTradingState>["state"];
    quantityLoading: boolean;
    ordersFailed: boolean;
  },
): string | null {
  if (state.stale) return "This may be out of date, so you can't decide yet.";
  if (state.otherDecision) return "Waiting for the answer about another order.";
  if (state.trading === "stopped") {
    return "Trading is stopped, so you can't approve this. You can still reject it.";
  }
  if (state.trading !== "enabled") {
    return "You can't approve this until it is known whether trading is stopped.";
  }
  if (!Number.isFinite(item.expiresAt)) {
    return "The server did not say when this expires, so you can't approve it.";
  }
  if (state.quantityLoading) return "Checking the quantity.";
  if (!item.order) {
    return state.ordersFailed
      ? "The quantity could not be read, so you can't approve this yet."
      : "The quantity is missing from the ledger, so you can't approve this.";
  }
  if (item.approval.limit_price == null) {
    return "The limit price is missing, so you can't approve this.";
  }
  return null;
}

/** Reads this page depends on that failed on their own. */
function MissingData({
  orders,
  tradingUnknown,
}: {
  orders: Resource<OrdersResponse>;
  tradingUnknown: boolean;
}) {
  const killSwitch = useResource<KillSwitchResponse>("/api/kill-switch");
  return (
    <>
      {tradingUnknown && (
        <FailureAlert
          tone="warning"
          title="Trading status is unavailable"
          error={killSwitch.error}
          retry={killSwitch.reload}
          retrying={killSwitch.fetching}
        >
          <p className="mt-1">You can&apos;t approve orders until it is back.</p>
        </FailureAlert>
      )}
      {orders.error != null && (
        <FailureAlert
          tone="warning"
          title="Orders could not be read"
          error={orders.error}
          retry={orders.reload}
          retrying={orders.fetching}
        >
          <p className="mt-1">
            You can&apos;t approve without quantities. Orders you approved that are not sent yet may be
            missing here.
          </p>
        </FailureAlert>
      )}
    </>
  );
}

function NothingPending() {
  return (
    <Card>
      <EmptyState
        icon={ClipboardCheck}
        title="No pending proposals."
        action={
          <Button asChild>
            <Link href="/screener">Screen stocks</Link>
          </Button>
        }
      >
        When you propose a trade, it waits here until you approve or reject it.
      </EmptyState>
    </Card>
  );
}

function ApprovalsSkeleton() {
  return (
    <Loading
      label="Loading approvals"
      className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start lg:gap-8 xl:grid-cols-[360px_minmax(0,1fr)]"
    >
      <div className="panel hidden lg:block">
        <div className="p-(--card-padding) pb-2">
          <Skeleton className="h-6 w-40" />
        </div>
        <SkeletonRows rows={3} />
      </div>
      <div className="panel @container">
        <div className="flex items-start gap-3 p-(--card-padding)">
          <Skeleton className="size-9 rounded-control" />
          <div className="flex-1 space-y-3">
            <Skeleton className="h-6 w-44" />
            <Skeleton className="h-5 w-32" />
          </div>
          <Skeleton className="size-16 rounded-full" />
        </div>
        <div className="grid border-t border-divider @2xl:grid-cols-[minmax(0,1fr)_296px]">
          <div className="space-y-6 p-(--card-padding) @2xl:col-start-2 @2xl:border-l @2xl:border-divider">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="flex justify-between">
                <Skeleton className="h-5 w-28" />
                <Skeleton className="h-5 w-20" />
              </div>
            ))}
            <div className="space-y-2">
              <Skeleton className="h-12 w-full rounded-control" />
              <Skeleton className="h-12 w-full rounded-control" />
            </div>
          </div>
          <div className="hidden space-y-6 p-(--card-padding) @2xl:col-start-1 @2xl:row-start-1 @2xl:block">
            <Skeleton className="h-5 w-60" />
            <Skeleton className="h-60 w-full" />
          </div>
        </div>
      </div>
    </Loading>
  );
}

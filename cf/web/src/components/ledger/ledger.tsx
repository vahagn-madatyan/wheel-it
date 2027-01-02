"use client";

import { ScrollText } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PremiumChart } from "@/components/charts/premium-chart";
import { PageHeader } from "@/components/domain/page-header";
import { OrderDetail } from "@/components/ledger/order-detail";
import { NO_FILTERS } from "@/components/ledger/order-facts";
import { OrderList, rowButtonId } from "@/components/ledger/order-list";
import { Summary } from "@/components/ledger/summary";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  EmptyState,
  FailureAlert,
  Loading,
  Skeleton,
  SkeletonRows,
} from "@/components/ui/feedback";
import { usePolling, useResource } from "@/lib/resource";
import type { OrdersResponse } from "@/lib/types";

const PATH = "/api/orders";

export function Ledger() {
  const resource = useResource<OrdersResponse>(PATH);
  usePolling([PATH], 30_000);
  // Kept here so a failed refresh does not clear the filters or lose the open order.
  const [filters, setFilters] = useState(NO_FILTERS);
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const orders = resource.data?.orders ?? [];
  const order = orders.find((row) => row.clientOrderId === selected);

  return (
    <div data-testid="ledger">
      <PageHeader title="Ledger" description="Every paper order, from proposal to fill." />
      {resource.loading ? (
        <LedgerSkeleton />
      ) : resource.error ? (
        <FailureAlert
          title="Orders are unavailable"
          error={resource.error}
          retry={resource.reload}
          retrying={resource.fetching}
        />
      ) : orders.length === 0 ? (
        <Card>
          <EmptyState
            icon={ScrollText}
            title="No orders yet"
            action={
              <Button asChild>
                <Link href="/screener">Screen stocks</Link>
              </Button>
            }
          >
            Each order you propose is recorded here. Screen stocks to find the first one.
          </EmptyState>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12 lg:gap-8">
          {/* The cap keeps the totals from stretching when the chart's table is opened. */}
          <Summary orders={orders} className="lg:order-last lg:col-span-4 lg:max-h-[500px]" />
          <PremiumChart orders={orders} className="lg:col-span-8" />
          <OrderList
            orders={orders}
            filters={filters}
            onFilters={setFilters}
            onSelect={(id) => {
              setSelected(id);
              setOpen(true);
            }}
            className="lg:order-last lg:col-span-12"
          />
          {order && (
            <OrderDetail
              order={order}
              open={open}
              onOpenChange={setOpen}
              returnFocus={() => document.getElementById(rowButtonId(order))?.focus()}
            />
          )}
        </div>
      )}
    </div>
  );
}

function LedgerSkeleton() {
  return (
    <Loading label="Loading orders" className="grid gap-6 lg:grid-cols-12 lg:gap-8">
      <Summary className="lg:order-last lg:col-span-4" />
      <Card className="p-(--card-padding) lg:col-span-8">
        <Skeleton className="h-6 w-64 max-w-full" />
        <Skeleton className="mt-2 h-8 w-96 max-w-full sm:h-3.5" />
        <div className="mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <Skeleton className="h-11 w-36" />
          <Skeleton className="h-13 w-full rounded-[12px] sm:w-52" />
        </div>
        <Skeleton className="mt-4 h-48 lg:h-56" />
        <Skeleton className="mt-5 mb-3 h-5 w-28" />
      </Card>
      <Card className="lg:order-last lg:col-span-12">
        <div className="flex flex-col gap-4 p-(--card-padding) md:flex-row md:items-end md:justify-between">
          <Skeleton className="h-11 w-40" />
          <div className="pt-6 md:w-110">
            <Skeleton className="h-11 rounded-control" />
          </div>
        </div>
        <SkeletonRows rows={6} className="border-t border-divider" />
      </Card>
    </Loading>
  );
}

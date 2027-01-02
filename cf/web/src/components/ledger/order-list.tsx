"use client";

import { Search, SearchX } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { OptionLabel, TickerMonogram } from "@/components/domain/contract";
import { OrderSummary } from "@/components/domain/order-row";
import {
  filledOf,
  listDateTime,
  matches,
  NO_FILTERS,
  searchText,
  type Filters,
} from "@/components/ledger/order-facts";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { dayHeading, money, plural, quantity, timeZoneLabel } from "@/lib/format";
import { useMediaQuery } from "@/lib/hooks";
import { actionLabel, STATUS_GROUPS } from "@/lib/labels";
import { underlyingOf } from "@/lib/occ";
import type { Order } from "@/lib/types";
import { cn } from "@/lib/utils";

const PAGE = 50;

/** The control that opens an order, so focus can return to it. */
export function rowButtonId(order: Order): string {
  return `order-${order.clientOrderId}`;
}

interface RowsProps {
  orders: Order[];
  zone: string;
  onSelect: (clientOrderId: string) => void;
}

export function OrderList({
  orders,
  filters,
  onFilters,
  onSelect,
  className,
}: {
  orders: Order[];
  filters: Filters;
  onFilters: (filters: Filters) => void;
  onSelect: (clientOrderId: string) => void;
  className?: string;
}) {
  const [limit, setLimit] = useState(PAGE);
  const search = useRef<HTMLInputElement>(null);
  // One layout at a time, so each order has a single row to open and return focus to.
  const wide = useMediaQuery("(min-width: 768px)");
  const sorted = useMemo(
    () =>
      [...orders]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .map((order) => ({ order, text: searchText(order) })),
    [orders],
  );
  const found = sorted
    .filter(({ order, text }) => matches(order, text, filters))
    .map(({ order }) => order);
  const shown = found.slice(0, limit);
  const zone = timeZoneLabel();
  const Rows = wide ? OrderTable : OrderDays;

  function filter(next: Filters) {
    onFilters(next);
    setLimit(PAGE);
  }

  function showMore() {
    const next = found[limit];
    flushSync(() => setLimit(limit + PAGE));
    // The button may be gone now, so keyboard focus moves on to the first new order.
    if (next) document.getElementById(rowButtonId(next))?.focus({ preventScroll: true });
  }

  return (
    <Card aria-labelledby="orders" className={cn("overflow-hidden", className)}>
      <div className="flex flex-col gap-4 p-(--card-padding) md:flex-row md:items-end md:justify-between md:gap-6">
        <div>
          <h2 id="orders" className="text-section">
            Orders
          </h2>
          <p className="num mt-1 text-secondary text-muted-foreground">
            <span role="status">
              {found.length === orders.length
                ? plural(orders.length, "order")
                : `${quantity(found.length)} of ${plural(orders.length, "order")}`}
            </span>
            <span className="md:hidden"> · Times in {zone}</span>
          </p>
        </div>
        <div className="grid gap-3 min-[360px]:grid-cols-[minmax(0,1fr)_148px] md:w-[440px] md:grid-cols-[minmax(0,1fr)_168px]">
          <Field label="Search">
            {(control) => (
              <div className="relative">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute top-3 left-3 size-5 stroke-[1.75] text-muted-foreground"
                />
                <Input
                  {...control}
                  ref={search}
                  type="search"
                  data-testid="ledger-search"
                  value={filters.query}
                  onChange={(event) => filter({ ...filters, query: event.target.value })}
                  placeholder="Ticker, strike"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="search"
                  className="pl-10"
                />
              </div>
            )}
          </Field>
          <Field label="Status">
            {({ id }) => (
              <Select
                id={id}
                data-testid="ledger-status"
                value={filters.status}
                onChange={(status) => filter({ ...filters, status })}
                options={STATUS_GROUPS}
              />
            )}
          </Field>
        </div>
      </div>
      {found.length === 0 ? (
        <EmptyState
          level={3}
          icon={SearchX}
          title="No matching orders"
          className="border-t border-divider"
          action={
            <Button
              variant="outline"
              onClick={() => {
                filter(NO_FILTERS);
                search.current?.focus();
              }}
            >
              Clear filters
            </Button>
          }
        >
          {describe(filters)}
        </EmptyState>
      ) : (
        <Rows orders={shown} zone={zone} onSelect={onSelect} />
      )}
      {shown.length < found.length && (
        <div className="flex items-center justify-between gap-4 border-t border-divider px-(--card-padding) py-3">
          <span className="num text-secondary text-muted-foreground">
            {quantity(shown.length)} of {quantity(found.length)} shown
          </span>
          <Button variant="outline" onClick={showMore}>
            Show more
          </Button>
        </div>
      )}
    </Card>
  );
}

function describe({ query, status }: Filters): string {
  const text = query.trim();
  const label = STATUS_GROUPS.find((group) => group.value === status)?.label;
  const withStatus = status === "all" ? "" : ` with the status “${label}”`;
  return text ? `Nothing matches “${text}”${withStatus}.` : `There are no orders${withStatus}.`;
}

function OrderTable({ orders, zone, onSelect }: RowsProps) {
  return (
    <Table label="Orders" className="border-t border-divider">
      <thead>
        <tr>
          <Th>Date ({zone})</Th>
          <Th>Contract</Th>
          <Th className="hidden xl:table-cell">Action</Th>
          <Th align="right">Limit</Th>
          <Th align="right">Filled</Th>
          <Th className="xl:pl-8">Status</Th>
        </tr>
      </thead>
      <tbody>
        {orders.map((order) => (
          // The whole row is a shortcut; the button inside it is the real control, and its click bubbles here.
          <Tr
            key={order.clientOrderId}
            data-testid={`ledger-row-${order.clientOrderId}`}
            onClick={() => onSelect(order.clientOrderId)}
            className="cursor-pointer transition-colors duration-140 hover:bg-subtle"
          >
            <Td className="num">
              {listDateTime(order.createdAt, zone).map((part) => (
                <span
                  key={part}
                  className="mr-1.5 block whitespace-nowrap last:mr-0 last:text-muted-foreground xl:inline-block"
                >
                  {part}
                </span>
              ))}
            </Td>
            <Td className="py-1">
              <button
                type="button"
                id={rowButtonId(order)}
                aria-haspopup="dialog"
                className="-mx-2 flex min-h-11 items-center gap-3 rounded-control px-2 text-left whitespace-nowrap"
              >
                <TickerMonogram ticker={underlyingOf(order.symbol)} />
                <span>
                  <OptionLabel symbol={order.symbol} className="block font-medium" />
                  <span className="block text-secondary text-muted-foreground xl:hidden">
                    {actionLabel(order.intentType)}
                  </span>
                </span>
              </button>
            </Td>
            <Td className="hidden whitespace-nowrap xl:table-cell">{actionLabel(order.intentType)}</Td>
            <Td align="right">{money(order.sentLimitPrice ?? order.limitPrice)}</Td>
            <Td align="right" className="whitespace-nowrap">
              {filledOf(order)}
            </Td>
            <Td className="xl:pl-8">
              <StatusBadge status={order.status} />
            </Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

function OrderDays({ orders, zone, onSelect }: RowsProps) {
  const days = new Map<string, Order[]>();
  for (const order of orders) {
    const day = dayHeading(order.createdAt);
    days.set(day, [...(days.get(day) ?? []), order]);
  }
  return [...days].map(([day, rows]) => (
    <div key={day} className="border-t border-divider">
      <h3 className="px-(--card-padding) pt-4 pb-1 text-secondary font-medium text-muted-foreground">
        {day}
      </h3>
      <ul className="divide-y divide-divider">
        {rows.map((order) => (
          <li key={order.clientOrderId}>
            <button
              type="button"
              id={rowButtonId(order)}
              data-testid={`ledger-row-${order.clientOrderId}`}
              aria-haspopup="dialog"
              onClick={() => onSelect(order.clientOrderId)}
              className="flex min-h-16 w-full items-center gap-3 px-(--card-padding) py-3 transition-colors duration-140 hover:bg-subtle focus-visible:-outline-offset-2"
            >
              <OrderSummary order={order} when={listDateTime(order.createdAt, zone).at(-1)!} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  ));
}

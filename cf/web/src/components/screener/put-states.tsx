"use client";

import { Check, Plus, ScanSearch, SearchX } from "lucide-react";
import { presetLabel, TickerChip } from "@/components/screener/filters";
import { parseTickers, type PutQuery } from "@/components/screener/run";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, Loading, Skeleton } from "@/components/ui/feedback";
import { plural } from "@/lib/format";
import { reasonText } from "@/lib/labels";
import type { PutScreenResults } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Two cards side by side, except where the form panel leaves room for only one. */
export const CARD_COLUMNS = "md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2";

const EXAMPLES = ["F", "KO", "INTC"];

/** What a preset can rule out. The server does not say which check a stock failed. */
const SKIP_HELP =
  "A preset can rule out a stock for its size, industry, trading volume or estimated premium. Every preset also skips stocks with earnings in the next 14 days, and stocks where 100 shares cost more than your budget.";

type SkippedStocks = NonNullable<PutScreenResults["skipped"]>;

/** One line per reason, with the tickers it applies to. */
function SkipReasons({ skipped }: { skipped: SkippedStocks }) {
  const groups = new Map<string, string[]>();
  for (const { symbol, reason } of skipped) {
    groups.set(reason, [...(groups.get(reason) ?? []), symbol]);
  }
  return (
    <dl className="space-y-2">
      {[...groups].map(([reason, symbols]) => (
        <div key={reason} className="flex flex-wrap items-baseline gap-x-2">
          <dt className="font-semibold">{symbols.join(", ")}</dt>
          <dd className="text-muted-foreground">{reasonText(reason)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Skipped({ skipped }: { skipped: SkippedStocks }) {
  return (
    <section aria-labelledby="skipped" className="panel p-(--card-padding) text-body">
      <h2 id="skipped" className="text-section">
        {plural(skipped.length, "stock")} skipped
      </h2>
      <div className="mt-3">
        <SkipReasons skipped={skipped} />
      </div>
      <p className="mt-2 text-secondary text-pretty text-muted-foreground">{SKIP_HELP}</p>
    </section>
  );
}

export function FirstVisit({
  tickers,
  onTickers,
}: {
  tickers: string;
  onTickers: (value: string) => void;
}) {
  const chosen = parseTickers(tickers);
  return (
    <Card className="flex h-full flex-col justify-center">
      <EmptyState
        icon={ScanSearch}
        title="Find a put to sell"
        action={
          <div role="group" aria-label="Example tickers" className="flex flex-wrap justify-center gap-2">
            {EXAMPLES.map((symbol) => {
              const selected = chosen.includes(symbol);
              return (
                <TickerChip
                  key={symbol}
                  icon={selected ? Check : Plus}
                  selected={selected}
                  onPress={() =>
                    onTickers(
                      (selected
                        ? chosen.filter((item) => item !== symbol)
                        : [...chosen, symbol]
                      ).join(", "),
                    )
                  }
                >
                  {symbol}
                </TickerChip>
              );
            })}
          </div>
        }
      >
        Enter stocks you would be happy to own, or pick an example to add it. Then run the screen.
        Each match gets a score from 0 to 100.
      </EmptyState>
    </Card>
  );
}

export function NoMatches({
  query,
  skipped,
  onEdit,
}: {
  query: PutQuery;
  skipped: SkippedStocks;
  onEdit: () => void;
}) {
  return (
    <Card>
      <EmptyState
        icon={SearchX}
        title="No stocks matched"
        action={
          <Button variant="outline" onClick={onEdit}>
            Change tickers
          </Button>
        }
      >
        Nothing fit the {presetLabel(query.preset)} preset. Try another preset or different tickers.
      </EmptyState>
      {skipped.length > 0 && (
        <div className="border-t border-divider p-(--card-padding) text-body">
          <SkipReasons skipped={skipped} />
          <p className="mt-2 text-secondary text-pretty text-muted-foreground">{SKIP_HELP}</p>
        </div>
      )}
    </Card>
  );
}

export function Scanning({ query, wide }: { query: PutQuery; wide: boolean }) {
  const count = query.tickers.length;
  const placeholders = query.tickers.slice(0, 4);
  const header = (
    <>
      <h2 className="text-section">Screening {plural(count, "stock")}</h2>
      <p className="mt-1 text-secondary text-muted-foreground">
        Checking prices, earnings dates and option quotes.
      </p>
    </>
  );
  if (wide) {
    return (
      <Card>
        <div className="p-(--card-padding) pb-2">{header}</div>
        <Loading label="Screening">
          <div className="h-11 border-b border-divider" />
          <div className="divide-y divide-divider">
            {placeholders.map((ticker) => (
              <div key={ticker} className="px-(--card-padding) py-4">
                <div className="flex items-center gap-3">
                  <Skeleton className="size-9 rounded-control" />
                  <div className="mr-auto space-y-2">
                    <Skeleton className="h-4 w-14" />
                    <Skeleton className="h-3 w-32" />
                  </div>
                  <Skeleton className="h-4 w-14" />
                  <Skeleton className="mx-4 size-11 rounded-full" />
                  {[0, 1, 2, 3].map((cell) => (
                    <Skeleton key={cell} className="mx-4 h-4 w-10" />
                  ))}
                </div>
                <div className="mt-3 flex items-center gap-3 pl-12">
                  <Skeleton className="mr-auto h-3 w-48" />
                  <Skeleton className="h-11 w-30 rounded-control" />
                  <Skeleton className="h-11 w-30 rounded-control" />
                </div>
              </div>
            ))}
          </div>
        </Loading>
      </Card>
    );
  }
  return (
    <div>
      {header}
      <Loading
        label="Screening"
        className={cn("mt-4 grid gap-4", count > 1 && CARD_COLUMNS)}
      >
        {placeholders.map((ticker) => (
          <div key={ticker} className="panel p-(--card-padding)">
            <div className="flex items-start gap-3">
              <Skeleton className="size-9 rounded-control" />
              <div className="flex-1 space-y-2 pt-1">
                <Skeleton className="h-4 w-14" />
                <Skeleton className="h-3 w-2/3" />
              </div>
              <Skeleton className="size-14 rounded-full" />
            </div>
            <div className="mt-6 space-y-5">
              {[0, 1, 2].map((line) => (
                <div key={line} className="flex justify-between">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-4 w-16" />
                </div>
              ))}
            </div>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <Skeleton className="h-11 rounded-control" />
              <Skeleton className="h-11 rounded-control" />
            </div>
          </div>
        ))}
      </Loading>
    </div>
  );
}

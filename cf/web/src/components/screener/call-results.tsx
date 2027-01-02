"use client";

import { Layers, TriangleAlert } from "lucide-react";
import { ChainFootnote, ChainTable, ReferenceNote } from "@/components/screener/chain";
import { heldShares } from "@/components/screener/filters";
import {
  ProposalOutcome,
  ProposeButton,
  StoppedNote,
  type ProposalState,
} from "@/components/screener/proposal";
import type { CallRun } from "@/components/screener/run";
import { BlockedScreen } from "@/components/screener/run-states";
import { TickerMonogram } from "@/components/domain/contract";
import { Card, Stat } from "@/components/ui/card";
import { EmptyState, Loading, Skeleton } from "@/components/ui/feedback";
import { money, plural } from "@/lib/format";
import { expirationText, formatExpiry } from "@/lib/occ";
import { useResource } from "@/lib/resource";
import type { CallScreenResults, PositionsResponse } from "@/lib/types";

export function CallResults({
  run,
  onRetry,
  proposal,
}: {
  run: CallRun;
  onRetry: () => void;
  proposal: ProposalState;
}) {
  if (run.status === "idle") {
    return (
      <Card className="flex h-full flex-col justify-center">
        <EmptyState icon={Layers} title="Sell a call on shares you hold">
          Choose a stock you hold 100 shares of, then run the screen. It lists calls with strikes at
          or above your average entry price.
        </EmptyState>
      </Card>
    );
  }
  if (run.status === "running") return <Scanning ticker={run.query} />;
  if (run.status === "failed") {
    return <BlockedScreen error={run.error} tickers={[run.query]} onRetry={onRetry} />;
  }
  return <Calls results={run.data} proposal={proposal} />;
}

function Calls({ results, proposal }: { results: CallScreenResults; proposal: ProposalState }) {
  const { symbol, expiry, calls } = results;
  return (
    <Card aria-labelledby="calls">
      <div className="p-(--card-padding)">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-3">
            <TickerMonogram ticker={symbol} />
            <div>
              <h2 id="calls" className="text-section">
                {symbol} covered calls
              </h2>
              <p className="num text-secondary text-muted-foreground">
                {plural(calls.length, "contract")}
              </p>
            </div>
          </div>
          <ProposeButton symbol={symbol} choice="call" proposal={proposal} />
        </div>
        <StoppedNote answered={proposal.outcome?.symbol === symbol} className="mt-3" />
        <Uncovered symbol={symbol} />
        <ProposalOutcome symbol={symbol} proposal={proposal} className="mt-4" />
        <dl className="mt-5 grid grid-cols-2 gap-4">
          <Stat label="Expiration" value={formatExpiry(expiry)} hint={expirationText(expiry)} />
          <Stat
            label="Average entry"
            value={money(results.cost_basis)}
            hint="Lower strikes are left out"
          />
        </dl>
        <ReferenceNote className="mt-5" />
      </div>
      <ChainTable label={`${symbol} calls · ${formatExpiry(expiry)}`} rows={calls} />
      <ChainFootnote className="border-t border-divider p-(--card-padding)" />
    </Card>
  );
}

/** The server checks for 100 shares, not whether an earlier call already relies on them. */
function Uncovered({ symbol }: { symbol: string }) {
  const positions = useResource<PositionsResponse>("/api/positions");
  const held = positions.error
    ? undefined
    : heldShares(positions.data?.positions ?? []).find((row) => row.symbol === symbol);
  if (!held || held.shares - held.callsSold * 100 >= 100) return null;
  return (
    <p className="num mt-3 flex gap-2 text-secondary text-pretty">
      <TriangleAlert aria-hidden className="mt-px size-4 shrink-0 stroke-2 text-warning" />
      You already sold {plural(held.callsSold, "call")} against your {plural(held.shares, "share")}.
      Another one would not be covered.
    </p>
  );
}

function Scanning({ ticker }: { ticker: string }) {
  return (
    <Card>
      <div className="p-(--card-padding)">
        <h2 className="text-section">Screening {ticker}</h2>
        <p className="mt-1 text-secondary text-muted-foreground">
          Checking your shares, the price and option quotes.
        </p>
      </div>
      <Loading label="Screening">
        <div className="divide-y divide-divider border-t border-divider">
          {[0, 1, 2, 3, 4].map((row) => (
            <div key={row} className="flex h-12 items-center justify-between px-(--card-padding)">
              <Skeleton className="h-4 w-12" />
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-10" />
              <Skeleton className="h-4 w-8" />
              <Skeleton className="h-6 w-14" />
            </div>
          ))}
        </div>
      </Loading>
    </Card>
  );
}

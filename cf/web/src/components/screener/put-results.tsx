"use client";

import { useId } from "react";
import { ChainSheet } from "@/components/screener/chain";
import { presetLabel } from "@/components/screener/filters";
import {
  ProposalOutcome,
  ProposeButton,
  StoppedNote,
  type ProposalState,
} from "@/components/screener/proposal";
import {
  earningsWhen,
  ResultsTable,
  sortRows,
  startSort,
  type Sort,
  type SortKey,
} from "@/components/screener/results-table";
import { CARD_COLUMNS, FirstVisit, NoMatches, Scanning, Skipped } from "@/components/screener/put-states";
import type { PutRun } from "@/components/screener/run";
import { BlockedScreen } from "@/components/screener/run-states";
import { hasFundamentals, SCORE_PARTS, ScoreBreakdown } from "@/components/screener/scores";
import { TickerMonogram } from "@/components/domain/contract";
import { ScoreRing } from "@/components/domain/rings";
import { Card } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/collapsible";
import { Select } from "@/components/ui/select";
import { MISSING, money, percent, plural, timeOfDay } from "@/lib/format";
import { useMediaQuery } from "@/lib/hooks";
import { formatExpiry } from "@/lib/occ";
import type { StockRow } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Beside the 320px panel, eight columns only fit from here. Narrower screens get cards. */
const TABLE_WIDTH = "(min-width: 1420px)";

export function matches(count: number): string {
  return plural(count, "stock matches", "stocks match");
}

export function PutResults({
  run,
  tickers,
  onTickers,
  onRetry,
  onEdit,
  sort,
  onSort,
  proposal,
}: {
  run: PutRun;
  tickers: string;
  onTickers: (value: string) => void;
  onRetry: () => void;
  onEdit: () => void;
  sort: Sort;
  onSort: (sort: Sort) => void;
  proposal: ProposalState;
}) {
  const wide = useMediaQuery(TABLE_WIDTH);
  if (run.status === "idle") return <FirstVisit tickers={tickers} onTickers={onTickers} />;
  if (run.status === "running") return <Scanning query={run.query} wide={wide} />;
  if (run.status === "failed") {
    return <BlockedScreen error={run.error} tickers={run.query.tickers} onRetry={onRetry} />;
  }
  const { results: rows, skipped = [] } = run.data;
  if (rows.length === 0) return <NoMatches query={run.query} skipped={skipped} onEdit={onEdit} />;

  const header = (
    <ResultsHeader
      count={rows.length}
      detail={`${presetLabel(run.query.preset)} preset · ${timeOfDay(run.finishedAt)}`}
      sort={wide ? null : sort}
      onSort={onSort}
    />
  );
  return (
    <div className="grid gap-4">
      {wide ? (
        <Card>
          <div className="p-(--card-padding) pb-2">
            {header}
            <StoppedNote className="mt-3" />
          </div>
          <ResultsTable rows={rows} sort={sort} onSort={onSort} proposal={proposal} />
          <TableNotes rows={rows} />
        </Card>
      ) : (
        <>
          {header}
          <ul className={cn("grid items-start gap-4", rows.length > 1 && CARD_COLUMNS)}>
            {sortRows(rows, sort).map((row) => (
              <ResultCard key={row.symbol} row={row} proposal={proposal} />
            ))}
          </ul>
          <DataNotes rows={rows} />
        </>
      )}
      {skipped.length > 0 && <Skipped skipped={skipped} />}
    </div>
  );
}

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: "wheelScore", label: "Score" },
  { value: "premiumScore", label: "Premium" },
  { value: "liquidityScore", label: "Liquidity" },
  { value: "stabilityScore", label: "Stability" },
  { value: "fundamentalsScore", label: "Fundamentals" },
  { value: "price", label: "Price" },
  { value: "earningsDays", label: "Earnings" },
  { value: "symbol", label: "Ticker" },
];

function ResultsHeader({
  count,
  detail,
  sort,
  onSort,
}: {
  count: number;
  detail: string;
  sort: Sort | null;
  onSort: (sort: Sort) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-section">{matches(count)}</h2>
        <p className="num mt-1 text-secondary text-muted-foreground">{detail}</p>
      </div>
      {sort && count > 2 && (
        <div className="flex shrink-0 items-center gap-2">
          <label htmlFor={id} className="text-secondary text-muted-foreground">
            Sort
          </label>
          <Select
            id={id}
            value={sort.key}
            onChange={(key) => onSort(startSort(key))}
            options={SORT_OPTIONS}
            className="w-auto"
          />
        </div>
      )}
    </div>
  );
}

function ResultCard({ row, proposal }: { row: StockRow; proposal: ProposalState }) {
  return (
    <li className="panel min-w-0" data-testid={`result-${row.symbol}`}>
      <div className="p-(--card-padding) pb-3">
        <div className="flex items-start gap-3">
          <TickerMonogram ticker={row.symbol} />
          <div className="min-w-0 flex-1">
            <h3 className="text-section">{row.symbol}</h3>
            <p className="truncate text-secondary text-muted-foreground">{row.name}</p>
            <p className="num mt-2 text-stat">
              <span className="sr-only">Price </span>
              {money(row.price)}
            </p>
          </div>
          <div className="flex flex-col items-center gap-1">
            <ScoreRing score={row.wheelScore} />
            <span className="text-caption text-muted-foreground">out of 100</span>
          </div>
        </div>
        <dl className="num mt-3 divide-y divide-divider text-body">
          <Fact label="Estimated premium">
            {percent(row.premiumYield)}
            <span className="font-normal text-muted-foreground"> a year</span>
          </Fact>
          <Fact label="Next earnings">
            {row.earningsDate ? formatExpiry(row.earningsDate) : MISSING}
            <span className="font-normal text-muted-foreground"> {earningsWhen(row)}</span>
          </Fact>
        </dl>
      </div>
      <Disclosure
        label="Score breakdown"
        className="border-y border-divider"
        triggerClassName="min-h-13 px-(--card-padding) text-body text-foreground focus-visible:-outline-offset-2"
        contentClassName="px-(--card-padding) pt-1 pb-(--card-padding)"
      >
        <ScoreBreakdown row={row} />
      </Disclosure>
      <div className="p-(--card-padding)">
        <div className="grid grid-cols-2 gap-3 *:min-w-0 *:px-2 *:only:col-span-2">
          <ChainSheet row={row} />
          <ProposeButton symbol={row.symbol} choice="put" proposal={proposal} />
        </div>
        {proposal.outcome?.symbol !== row.symbol && <StoppedNote className="mt-3" />}
        <ProposalOutcome symbol={row.symbol} proposal={proposal} className="mt-4" />
      </div>
    </li>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-semibold">{children}</dd>
    </div>
  );
}

function TableNotes({ rows }: { rows: StockRow[] }) {
  return (
    <div className="border-t border-divider">
      <Disclosure
        label="How scores work"
        triggerClassName="min-h-13 px-(--card-padding) focus-visible:-outline-offset-2"
        contentClassName="px-(--card-padding) pb-(--card-padding) text-secondary"
      >
        <dl className="grid grid-cols-2 gap-x-8 gap-y-4">
          {SCORE_PARTS.map(({ key, label, basis }) => (
            <div key={key}>
              <dt className="font-medium">{label}</dt>
              <dd className="mt-0.5 text-pretty text-muted-foreground">{basis}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-muted-foreground">
          Each part runs from 0 to 100. The preset decides how much each one counts.
        </p>
      </Disclosure>
      <div className="px-(--card-padding) pb-(--card-padding)">
        {!rows.every(hasFundamentals) && (
          <p className="mb-1 text-secondary text-pretty text-muted-foreground">
            Where fundamentals are unavailable, the total uses a neutral 50 in their place.
          </p>
        )}
        <DataNotes rows={rows} />
      </div>
    </div>
  );
}

function DataNotes({ rows }: { rows: StockRow[] }) {
  const undated = rows.filter((row) => !row.earningsDate).map((row) => row.symbol);
  return (
    <div className="space-y-1 text-secondary text-pretty text-muted-foreground">
      {undated.length > 0 && (
        <p>
          No earnings date was found for {undated.join(", ")}. The server needs one to accept a
          proposal.
        </p>
      )}
      <p>Prices are the latest daily close, not live quotes.</p>
    </div>
  );
}

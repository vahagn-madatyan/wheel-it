"use client";

/* Column sorting adapted from wheel-it-screener `src/components/main/ResultsTable.tsx` (Apache-2.0). See THIRD_PARTY_NOTICES.md. */
import { ChevronDown } from "lucide-react";
import { Fragment, useId, useState } from "react";
import { ChainSheet } from "@/components/screener/chain";
import { ProposalOutcome, ProposeButton, type ProposalState } from "@/components/screener/proposal";
import { partScore, ScoreBreakdown, type ScorePart } from "@/components/screener/scores";
import { TickerMonogram } from "@/components/domain/contract";
import { ScoreRing } from "@/components/domain/rings";
import { Table, Td, Th, type SortDirection } from "@/components/ui/table";
import { MISSING, money, percent, plural } from "@/lib/format";
import { formatExpiry } from "@/lib/occ";
import type { StockRow } from "@/lib/types";

export type SortKey =
  | "symbol"
  | "price"
  | "wheelScore"
  | "premiumYield"
  | "earningsDays"
  | ScorePart;

export interface Sort {
  key: SortKey;
  direction: SortDirection;
}

const COLUMNS: Array<{ key: SortKey; label: string }> = [
  { key: "symbol", label: "Stock" },
  { key: "price", label: "Price" },
  { key: "wheelScore", label: "Score" },
  { key: "premiumYield", label: "Est. premium" },
  { key: "earningsDays", label: "Earnings" },
];

/** The direction people mean first: best scores on top, names and dates in order. */
export function startSort(key: SortKey): Sort {
  const ascending = key === "symbol" || key === "price" || key === "earningsDays";
  return { key, direction: ascending ? "asc" : "desc" };
}

/** Pressing the active column again flips it. */
function nextSort(sort: Sort, key: SortKey): Sort {
  if (sort.key !== key) return startSort(key);
  return { key, direction: sort.direction === "asc" ? "desc" : "asc" };
}

function sortValue(row: StockRow, key: SortKey): string | number | null {
  if (key === "symbol") return row.symbol;
  if (key === "price" || key === "wheelScore" || key === "premiumYield" || key === "earningsDays") {
    return row[key] ?? null;
  }
  return partScore(row, key);
}

/** Missing values go last in either direction. Ties keep the server's order. */
export function sortRows(rows: StockRow[], { key, direction }: Sort): StockRow[] {
  const sign = direction === "asc" ? 1 : -1;
  return [...rows].sort((left, right) => {
    const a = sortValue(left, key);
    const b = sortValue(right, key);
    if (a === null || b === null) return Number(a === null) - Number(b === null);
    return sign * (typeof a === "string" ? a.localeCompare(String(b)) : a - Number(b));
  });
}

export function earningsWhen(row: StockRow): string {
  if (!row.earningsDate) return "No date found";
  if (row.earningsDays == null) return "";
  return row.earningsDays === 0 ? "today" : `in ${plural(row.earningsDays, "day")}`;
}

/** One row per stock. The score opens its four parts under the row. */
export function ResultsTable({
  rows,
  sort,
  onSort,
  proposal,
}: {
  rows: StockRow[];
  sort: Sort;
  onSort: (sort: Sort) => void;
  proposal: ProposalState;
}) {
  return (
    <Table label="Stocks that match">
      <thead>
        <tr>
          {COLUMNS.map(({ key, label }) => (
            <Th
              key={key}
              align={key === "symbol" ? "left" : "right"}
              // Only the active column shows an arrow. Five of them would not fit.
              className="px-2 [&:not([aria-sort])_svg]:hidden"
              sorted={sort.key === key ? sort.direction : null}
              onSort={() => onSort(nextSort(sort, key))}
            >
              {label}
            </Th>
          ))}
          <Th className="px-2">
            <span className="sr-only">Actions</span>
          </Th>
        </tr>
      </thead>
      <tbody>
        {sortRows(rows, sort).map((row) => (
          <ResultRow key={row.symbol} row={row} proposal={proposal} />
        ))}
      </tbody>
    </Table>
  );
}

const cell = "px-2 py-1.5";

function ResultRow({ row, proposal }: { row: StockRow; proposal: ProposalState }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const answered = proposal.outcome?.symbol === row.symbol;
  return (
    <Fragment>
      <tr className="border-t border-divider" data-testid={`result-${row.symbol}`}>
        <Td className={cell}>
          <div className="flex items-center gap-3">
            <TickerMonogram ticker={row.symbol} />
            <div className="min-w-0">
              <div className="text-body font-semibold">{row.symbol}</div>
              <div
                title={row.name}
                className="max-w-27 truncate text-secondary text-muted-foreground min-[1560px]:max-w-48"
              >
                {row.name}
              </div>
            </div>
          </div>
        </Td>
        <Td align="right" className={cell}>
          {money(row.price)}
        </Td>
        <Td align="right" className={cell}>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={() => setOpen(!open)}
            className="inline-flex items-center gap-1 rounded-control align-middle text-muted-foreground transition-colors duration-140 hover:text-foreground"
          >
            <ScoreRing score={row.wheelScore} className="size-11 text-foreground [&>svg]:size-11" />
            <span className="sr-only">, breakdown for {row.symbol}</span>
            <ChevronDown
              aria-hidden
              data-state={open ? "open" : "closed"}
              className="disclosure-chevron size-4 stroke-2"
            />
          </button>
        </Td>
        <Td align="right" className={cell}>
          {percent(row.premiumYield)}
          <div className="text-secondary text-muted-foreground">a year</div>
        </Td>
        <Td align="right" className={`${cell} whitespace-nowrap`}>
          {row.earningsDate ? formatExpiry(row.earningsDate) : MISSING}
          <div className="text-secondary text-muted-foreground">{earningsWhen(row)}</div>
        </Td>
        <Td className={cell}>
          <div className="flex justify-end gap-2">
            <ChainSheet row={row} label="Chain" />
            {/* A fixed width, so the row does not move while the label says Proposing. */}
            <ProposeButton
              symbol={row.symbol}
              choice="put"
              proposal={proposal}
              className="w-29 px-2"
            />
          </div>
        </Td>
      </tr>
      {open && (
        <tr id={id}>
          <Td colSpan={COLUMNS.length + 1} className="px-2 pt-2 pb-5">
            <ScoreBreakdown row={row} className="grid-cols-[1fr_1fr_1fr_180px] gap-x-6 pl-12" />
          </Td>
        </tr>
      )}
      {answered && (
        <tr>
          <Td colSpan={COLUMNS.length + 1} className="px-2 pt-2 pb-4">
            <ProposalOutcome symbol={row.symbol} proposal={proposal} className="ml-12" />
          </Td>
        </tr>
      )}
    </Fragment>
  );
}

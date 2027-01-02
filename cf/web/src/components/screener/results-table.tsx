"use client";

/* Column sorting adapted from wheel-it-screener `src/components/main/ResultsTable.tsx` (Apache-2.0). See THIRD_PARTY_NOTICES.md. */
import { ChainSheet } from "@/components/screener/chain";
import { ProposalOutcome, ProposeButton, type ProposalState } from "@/components/screener/proposal";
import { partScore, SCORE_PARTS, type ScorePart } from "@/components/screener/scores";
import { TickerMonogram } from "@/components/domain/contract";
import { ScoreRing } from "@/components/domain/rings";
import { Table, Td, Th, type SortDirection } from "@/components/ui/table";
import { decimal, MISSING, money, percent, plural } from "@/lib/format";
import { formatExpiry } from "@/lib/occ";
import type { StockRow } from "@/lib/types";

export type SortKey = "symbol" | "price" | "wheelScore" | "earningsDays" | ScorePart;

export interface Sort {
  key: SortKey;
  direction: SortDirection;
}

const COLUMNS: Array<{ key: SortKey; label: string }> = [
  { key: "symbol", label: "Stock" },
  { key: "price", label: "Price" },
  { key: "wheelScore", label: "Score" },
  ...SCORE_PARTS,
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
  if (key === "price" || key === "wheelScore" || key === "earningsDays") return row[key] ?? null;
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
              // Only the active column shows an arrow. Eight of them would not fit.
              className="px-2 [&:not([aria-sort])_svg]:hidden"
              sorted={sort.key === key ? sort.direction : null}
              onSort={() => onSort(nextSort(sort, key))}
            >
              {label}
            </Th>
          ))}
        </tr>
      </thead>
      {sortRows(rows, sort).map((row) => (
        <tbody
          key={row.symbol}
          data-testid={`result-${row.symbol}`}
          className="border-b border-divider last:border-b-0"
        >
          <tr>
            <Td className="px-2 pt-4">
              <div className="flex items-center gap-3">
                <TickerMonogram ticker={row.symbol} />
                <div className="min-w-0">
                  <div className="text-body font-semibold">{row.symbol}</div>
                  <div
                    title={row.name}
                    className="max-w-34 truncate text-secondary text-muted-foreground min-[1440px]:max-w-40"
                  >
                    {row.name}
                  </div>
                </div>
              </div>
            </Td>
            <Td align="right" className="px-2 pt-4">
              {money(row.price)}
            </Td>
            <Td align="right" className="px-2 pt-4">
              <ScoreRing score={row.wheelScore} className="size-11 [&>svg]:size-11" />
            </Td>
            {SCORE_PARTS.map(({ key }) => {
              const score = partScore(row, key);
              return (
                <Td key={key} align="right" className="px-2 pt-4">
                  {score !== null ? (
                    decimal(score, 0)
                  ) : (
                    <span className="text-muted-foreground">
                      {key === "fundamentalsScore" ? "Unavailable" : MISSING}
                    </span>
                  )}
                </Td>
              );
            })}
            <Td align="right" className="px-2 pt-4 whitespace-nowrap">
              {row.earningsDate ? formatExpiry(row.earningsDate) : MISSING}
              <div className="text-secondary text-muted-foreground">{earningsWhen(row)}</div>
            </Td>
          </tr>
          <tr>
            <Td colSpan={COLUMNS.length} className="px-2 pt-1 pb-4">
              <div className="flex items-center gap-3 pl-12">
                <p className="num mr-auto text-secondary text-muted-foreground">
                  Estimated premium{" "}
                  <span className="font-medium text-foreground">{percent(row.premiumYield)}</span> a
                  year
                </p>
                <ChainSheet row={row} />
                <ProposeButton symbol={row.symbol} choice="put" proposal={proposal} />
              </div>
              <ProposalOutcome symbol={row.symbol} proposal={proposal} className="mt-4 ml-12" />
            </Td>
          </tr>
        </tbody>
      ))}
    </Table>
  );
}

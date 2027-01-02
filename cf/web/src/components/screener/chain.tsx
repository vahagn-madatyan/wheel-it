"use client";

/* Columns and rating names adapted from wheel-it-screener `src/components/main/ChainModal.tsx` (Apache-2.0). See THIRD_PARTY_NOTICES.md. */
import { Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { decimal, MISSING, money } from "@/lib/format";
import type { Tone } from "@/lib/labels";
import { expirationText, formatExpiry, formatStrike } from "@/lib/occ";
import type { ChainRow, StockRow } from "@/lib/types";
import { cn } from "@/lib/utils";

/** The server's rating codes. Anything else is shown as the server wrote it. */
const RATING: Record<string, { label: string; tone: Tone }> = {
  best: { label: "Best", tone: "info" },
  good: { label: "Good", tone: "neutral" },
  ok: { label: "OK", tone: "neutral" },
  caution: { label: "Caution", tone: "warning" },
};

/** The server sends 0 when a side of the quote is missing. */
function quote(value: number): string {
  return value > 0 ? money(value) : MISSING;
}

/** Read-only contracts for one expiration. Rows have no actions: the server picks the contract. */
export function ChainTable({ label, rows }: { label: string; rows: ChainRow[] }) {
  return (
    <Table label={label}>
      <thead>
        <tr>
          <Th className="px-2">Strike</Th>
          <Th align="right" className="px-2">
            Bid / Ask
          </Th>
          <Th align="right" className="px-2">
            Delta
          </Th>
          <Th align="right" className="px-2">
            Score
          </Th>
          <Th align="right" className="px-2">
            Rating
          </Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const rating = RATING[row.rec.toLowerCase()] ?? { label: row.rec || MISSING, tone: "neutral" };
          const unscored = row.itm || row.rec.toLowerCase() === "itm";
          return (
            <Tr key={row.symbol ?? row.strike} className={cn(unscored && "text-muted-foreground")}>
              <Td className="num h-12 px-2 font-semibold">{formatStrike(row.strike)}</Td>
              <Td align="right" className="h-12 px-2">
                {quote(row.bid)} / {quote(row.ask)}
              </Td>
              <Td align="right" className="h-12 px-2">
                {decimal(row.delta)}
              </Td>
              {unscored ? (
                <Td align="right" colSpan={2} className="h-12 px-2 text-secondary">
                  In the money
                </Td>
              ) : (
                <>
                  <Td align="right" className="h-12 px-2 font-semibold">
                    {decimal(row.putScore, 0)}
                  </Td>
                  <Td align="right" className="h-12 px-2">
                    <Badge tone={rating.tone}>{rating.label}</Badge>
                  </Td>
                </>
              )}
            </Tr>
          );
        })}
      </tbody>
    </Table>
  );
}

/** Sits right beside every chain, so nobody mistakes a row for an order ticket. */
export function ReferenceNote({ className }: { className?: string }) {
  return (
    <p
      className={cn(
        "flex gap-2.5 rounded-[12px] bg-subtle px-4 py-3 text-secondary text-pretty",
        className,
      )}
    >
      <Info aria-hidden className="mt-px size-4 shrink-0 stroke-2 text-muted-foreground" />
      The server picks the contract when you propose. These rows are for reference.
    </p>
  );
}

export function ChainFootnote({ className }: { className?: string }) {
  return (
    <p className={cn("text-secondary text-pretty text-muted-foreground", className)}>
      The score runs from 0 to 100 and weighs the bid and ask spread, trading activity, premium,
      delta and volatility. In the money contracts are not scored. {MISSING} means the figure is
      missing.
    </p>
  );
}

export function ChainSheet({ row, label = "Option chain" }: { row: StockRow; label?: string }) {
  const chain = row.chain;
  if (!chain || chain.puts.length === 0) return null;
  const title = `${row.symbol} puts · ${formatExpiry(chain.expiry)}`;
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" aria-label={`${label} for ${row.symbol}`}>
          {label}
        </Button>
      </SheetTrigger>
      <SheetContent
        data-testid="chain-modal"
        title={title}
        description={
          <span className="num">
            {row.name} at {money(row.price)}. {expirationText(chain.expiry)}.
          </span>
        }
        bodyClassName="px-0"
      >
        <ReferenceNote className="mx-(--card-padding) mb-2" />
        <ChainTable label={title} rows={chain.puts} />
        <ChainFootnote className="border-t border-divider px-(--card-padding) pt-4" />
      </SheetContent>
    </Sheet>
  );
}

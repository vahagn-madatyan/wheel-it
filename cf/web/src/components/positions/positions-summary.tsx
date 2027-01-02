import type { ReactNode } from "react";
import { WheelTrack } from "@/components/domain/wheel";
import { Card } from "@/components/ui/card";
import { money } from "@/lib/format";
import { daysToExpiration, expirationText, formatExpiry } from "@/lib/occ";
import type { WheelRow } from "@/lib/wheel";

/** Only what follows from the holdings themselves. The API returns no market values. */
export function PositionsSummary({ rows, now }: { rows: WheelRow[]; now: number }) {
  const today = new Date(now);
  const counts = { put: 0, shares: 0, call: 0 };
  for (const row of rows) if (row.stage && row.stage !== "cash") counts[row.stage] += 1;

  const options = rows.flatMap((row) => row.options);
  const collateral = options.reduce(
    (sum, { qty, contract }) =>
      contract?.right === "put" && qty < 0 ? sum + contract.strike * 100 * -qty : sum,
    0,
  );
  const next = options
    .flatMap(({ contract }) => (contract ? [contract.expiry] : []))
    .filter((expiry) => daysToExpiration(expiry, today) >= 0)
    .sort()[0];

  return (
    <Card aria-label="Summary" className="lg:flex">
      <WheelTrack counts={counts} className="lg:flex-[5]" />
      <dl className="grid grid-cols-2 divide-x divide-divider border-t border-divider lg:flex-[4] lg:border-t-0 lg:border-l">
        <Cell label="Collateral for sold puts">{money(collateral)}</Cell>
        <Cell label="Next expiration">
          {next ? formatExpiry(next, today) : "None"}
          {next && (
            <span className="text-secondary font-normal tracking-normal text-muted-foreground">
              {expirationText(next, today)}
            </span>
          )}
        </Cell>
      </dl>
    </Card>
  );
}

/** Same rhythm as the cells of `WheelTrack`, which it sits beside. */
function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 px-3 py-3 first:pl-(--card-padding) md:px-4 lg:first:pl-4">
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className="num mt-1 flex flex-wrap items-baseline gap-x-2 text-stat">{children}</dd>
    </div>
  );
}

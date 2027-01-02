import { decimal, MISSING } from "@/lib/format";
import type { StockRow } from "@/lib/types";
import { cn } from "@/lib/utils";

export type ScorePart = "premiumScore" | "liquidityScore" | "stabilityScore" | "fundamentalsScore";

/** What the server scores, each from 0 to 100, and what it is based on. */
export const SCORE_PARTS: Array<{ key: ScorePart; label: string; basis: string }> = [
  {
    key: "premiumScore",
    label: "Premium",
    basis: "Estimated from the 52-week price range, not from option quotes.",
  },
  { key: "liquidityScore", label: "Liquidity", basis: "How many shares trade on an average day." },
  {
    key: "stabilityScore",
    label: "Stability",
    basis: "Where the price sits in its 52-week range.",
  },
  {
    key: "fundamentalsScore",
    label: "Fundamentals",
    basis: "P/E, dividend, return on equity and net margin.",
  },
];

const NEUTRAL_FUNDAMENTALS = "The total uses a neutral 50 in its place.";

/** With none of these figures the server falls back to 50, which is not a score. */
export function hasFundamentals(row: StockRow): boolean {
  return (
    row.pe != null || row.roe != null || row.netMargin != null || Number(row.dividendYield ?? 0) > 0
  );
}

export function partScore(row: StockRow, part: ScorePart): number | null {
  if (part === "fundamentalsScore" && !hasFundamentals(row)) return null;
  return row[part] ?? null;
}

/** Each part of one stock's score on a 0 to 100 bar. */
export function ScoreBreakdown({ row, className }: { row: StockRow; className?: string }) {
  return (
    <dl className={cn("grid content-start gap-4", className)}>
      {SCORE_PARTS.map(({ key, label, basis }) => {
        const score = partScore(row, key);
        const missing = key === "fundamentalsScore" && score === null;
        return (
          <div key={key} className="grid grid-cols-[1fr_auto] content-start items-baseline gap-x-3 text-body">
            <dt>{label}</dt>
            <dd className={missing ? "text-muted-foreground" : "num font-semibold"}>
              {missing ? "Unavailable" : score === null ? MISSING : decimal(score, 0)}
            </dd>
            <dd className="col-span-2">
              {score !== null && (
                <span aria-hidden className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-subtle">
                  <span
                    className="block h-full rounded-full bg-data"
                    style={{ width: `${Math.min(100, Math.max(0, score))}%` }}
                  />
                </span>
              )}
              <span className="mt-1.5 block text-secondary text-pretty text-muted-foreground">
                {missing ? NEUTRAL_FUNDAMENTALS : basis}
              </span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

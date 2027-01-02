import { money, percent } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Capital at risk against the confirmed budget. Over budget fills red and shows the true percentage. */
export function CapitalGauge({
  atRisk,
  budget,
  className,
}: {
  atRisk: number;
  budget: number;
  className?: string;
}) {
  const ratio = (atRisk / budget) * 100;
  const over = atRisk > budget;
  const label = percent(ratio);
  return (
    <div className={className}>
      <div className="flex items-baseline justify-between gap-3">
        <span className={cn("num text-stat", over && "text-loss")}>{label}</span>
        <span className="text-secondary text-muted-foreground">
          {over ? "over budget" : "of budget used"}
        </span>
      </div>
      <div
        role="meter"
        aria-label="Capital at risk"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, Math.max(0, Math.round(ratio)))}
        aria-valuetext={`${money(atRisk)} of ${money(budget)}, ${label}`}
        className="mt-2 h-3 overflow-hidden rounded-full border border-input bg-subtle"
      >
        <div
          className={cn("h-full rounded-full", over ? "bg-loss" : "bg-data")}
          style={{ width: `${Math.min(100, Math.max(0, ratio))}%` }}
        />
      </div>
      <dl className="mt-4 divide-y divide-divider text-body">
        {[
          ["At risk", money(atRisk)],
          ["Budget", money(budget)],
          over
            ? ["Over by", money(atRisk - budget)]
            : ["Left for new puts", money(budget - atRisk)],
        ].map(([term, value]) => (
          <div key={term} className="flex items-baseline justify-between gap-4 py-2.5 last:pb-0">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className={cn("num font-semibold", term === "Over by" && "text-loss")}>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

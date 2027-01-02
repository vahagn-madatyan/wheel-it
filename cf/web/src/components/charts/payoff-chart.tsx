"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/feedback";
import { money, plural, signedMoney } from "@/lib/format";
import { breakeven, cashCollateral, maxGain, maxLoss, type Payoff } from "@/lib/payoff";

const PayoffPlot = dynamic(() => import("@/components/charts/payoff-plot"), {
  ssr: false,
  loading: () => <Skeleton className="size-full" />,
});

/** Estimated profit or loss at expiration. Everything here is display only. */
export function PayoffChart({ payoff, className }: { payoff: Payoff; className?: string }) {
  const zero = breakeven(payoff);
  const collateral = cashCollateral(payoff);
  const shares = payoff.qty * 100;
  const rows: Array<[string, string, string?]> = [
    [
      maxGain(payoff) >= 0 ? "Max gain" : "Smallest loss",
      signedMoney(maxGain(payoff)),
      maxGain(payoff) >= 0 ? "text-gain" : "text-loss",
    ],
    ["Breakeven", zero == null ? "None" : money(zero)],
    ["Collateral", collateral == null ? plural(shares, "share") : money(collateral)],
    ["Loss if stock goes to $0", signedMoney(maxLoss(payoff)), "text-loss"],
  ];
  return (
    <figure className={className} data-testid="payoff-chart">
      <figcaption>
        <span className="block text-body font-semibold">Estimated profit or loss at expiration</span>
        <span className="mt-0.5 block text-secondary text-pretty text-muted-foreground">
          {payoff.kind === "short_put"
            ? "By stock price on expiration day, before fees."
            : "By stock price on expiration day, including your shares, before fees."}
        </span>
      </figcaption>
      <div className="mt-3 h-52 lg:h-60">
        <PayoffPlot payoff={payoff} />
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
        {rows.map(([term, value, tone]) => (
          <div key={term} className="min-w-0">
            <dt className="text-secondary text-muted-foreground">{term}</dt>
            <dd className={`num mt-0.5 text-body font-semibold ${tone ?? ""}`}>{value}</dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

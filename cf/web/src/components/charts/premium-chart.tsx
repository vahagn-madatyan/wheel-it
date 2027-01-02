"use client";

import { ChartColumn } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/segmented";
import { money, plural } from "@/lib/format";
import { summarizePremium, type PremiumRange } from "@/lib/premium";
import type { Order } from "@/lib/types";

const PremiumPlot = dynamic(() => import("@/components/charts/premium-plot"), {
  ssr: false,
  loading: () => <Skeleton className="size-full" />,
});

const RANGES: Array<{ value: PremiumRange; label: string }> = [
  { value: "7D", label: "7D" },
  { value: "30D", label: "30D" },
  { value: "All", label: "All" },
];

const UNIT = { day: "Day", week: "Week", month: "Month" } as const;

/** Estimated premium by fill date. Bars come only from filled orders. */
export function PremiumChart({ orders, className }: { orders: Order[]; className?: string }) {
  const [range, setRange] = useState<PremiumRange>("30D");
  const summary = useMemo(() => summarizePremium(orders, range), [orders, range]);
  const plotted = summary.buckets.filter((bucket) => bucket.fills > 0);
  return (
    <Card className={className} data-testid="premium-chart">
      <CardHeader
        title="Estimated premium (at limit price)"
        description="Filled puts and covered calls, by fill date. Actual fill prices are not available."
      />
      <CardBody>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div>
            <div className="num text-stat">{summary.fills > 0 ? money(summary.total) : "—"}</div>
            <div className="text-secondary text-muted-foreground">
              {summary.fills > 0 ? `from ${plural(summary.fills, "filled order")}` : "No fills in this range"}
            </div>
          </div>
          <Segmented
            label="Date range"
            value={range}
            onChange={setRange}
            options={RANGES}
            className="w-full sm:w-auto"
          />
        </div>
        {plotted.length > 0 ? (
          <>
            <div className="mt-4 h-48 lg:h-56">
              <PremiumPlot
                buckets={summary.buckets}
                label={`Estimated premium by ${summary.unit}`}
              />
            </div>
            <Disclosure label="Show as table" className="mt-2">
              <table className="w-full text-secondary">
                <caption className="sr-only">Estimated premium by {summary.unit}</caption>
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th scope="col" className="py-2 font-medium">
                      {UNIT[summary.unit]}
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      Filled orders
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      Estimated premium
                    </th>
                  </tr>
                </thead>
                <tbody className="num divide-y divide-divider border-t border-divider">
                  {plotted.map((bucket) => (
                    <tr key={bucket.key}>
                      <td className="py-2">{bucket.fullLabel}</td>
                      <td className="py-2 text-right">{bucket.fills}</td>
                      <td className="py-2 text-right font-medium">{money(bucket.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Disclosure>
          </>
        ) : (
          <div className="mt-4 flex h-32 flex-col items-center justify-center gap-2 rounded-[12px] bg-subtle px-6 text-center text-secondary text-muted-foreground">
            <ChartColumn aria-hidden className="size-5 stroke-[1.75]" />
            Premium appears here after a sold put or covered call fills.
          </div>
        )}
        {summary.excluded > 0 && (
          <p className="mt-3 text-secondary text-muted-foreground">
            {plural(summary.excluded, "filled order")} without a fill date or limit price{" "}
            {summary.excluded === 1 ? "is" : "are"} not included.
          </p>
        )}
      </CardBody>
    </Card>
  );
}

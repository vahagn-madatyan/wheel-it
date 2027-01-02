"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltip } from "@/components/charts/chart-tooltip";
import { compactMoney, money, plural } from "@/lib/format";
import type { PremiumBucket } from "@/lib/premium";

const AXIS = { fill: "var(--muted-foreground)", fontSize: 12 };

export default function PremiumPlot({
  buckets,
  label,
}: {
  buckets: PremiumBucket[];
  /** The chart can be focused to read its bars with the arrow keys, so it needs a name. */
  label: string;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart aria-label={label} data={buckets} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--divider)" />
        <XAxis
          dataKey="label"
          tick={AXIS}
          tickLine={false}
          axisLine={{ stroke: "var(--input)" }}
          tickMargin={8}
          minTickGap={24}
          // Not PreserveEnd: rounding can make it drop every date but one on narrow screens.
          interval="equidistantPreserveStart"
        />
        <YAxis
          tick={AXIS}
          tickLine={false}
          axisLine={false}
          width={52}
          tickCount={4}
          tickFormatter={compactMoney}
        />
        <Tooltip
          cursor={{ fill: "var(--subtle)" }}
          isAnimationActive={false}
          content={({ active, payload }) => {
            const bucket = payload?.[0]?.payload as PremiumBucket | undefined;
            if (!active || !bucket) return null;
            return (
              <ChartTooltip
                title={bucket.fullLabel}
                rows={[
                  ["Estimated premium", money(bucket.total)],
                  ["Filled", plural(bucket.fills, "order")],
                ]}
              />
            );
          }}
        />
        <Bar
          dataKey="total"
          fill="var(--data)"
          radius={[4, 4, 0, 0]}
          maxBarSize={24}
          isAnimationActive={false}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}

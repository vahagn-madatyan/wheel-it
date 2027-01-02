"use client";

import { useId } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartTooltip } from "@/components/charts/chart-tooltip";
import { compactMoney, money, signedMoney } from "@/lib/format";
import { formatStrike } from "@/lib/occ";
import { axisTicks, breakeven, payoffAt, payoffSeries, type Payoff, type PayoffPoint } from "@/lib/payoff";

const AXIS = { fill: "var(--muted-foreground)", fontSize: 12 };

export default function PayoffPlot({ payoff }: { payoff: Payoff }) {
  const id = useId();
  const points = payoffSeries(payoff);
  const zero = breakeven(payoff);
  const values = points.map((point) => point.value);
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  // Where profit turns into loss, as a fraction down the plotted shape.
  const split = max === min ? 0 : max / (max - min);
  const floor = min * 1.05;
  const ceiling = max > 0 ? max * 1.3 : 1;
  const label = { fontSize: 12, fontWeight: 600, fill: "var(--foreground)" };
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart
        aria-label="Estimated profit or loss at expiration"
        data={points}
        margin={{ top: 24, right: 8, bottom: 0, left: 0 }}
      >
        <defs>
          <linearGradient id={`${id}-stroke`} x1="0" y1="0" x2="0" y2="1">
            <stop offset={split} stopColor="var(--gain)" />
            <stop offset={split} stopColor="var(--loss)" />
          </linearGradient>
          <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset={split} stopColor="var(--gain)" stopOpacity={0.16} />
            <stop offset={split} stopColor="var(--loss)" stopOpacity={0.14} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} syncWithTicks stroke="var(--divider)" />
        <XAxis
          dataKey="price"
          type="number"
          domain={["dataMin", "dataMax"]}
          tick={AXIS}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          ticks={axisTicks(points[0]!.price, points.at(-1)!.price, 5)}
          minTickGap={28}
          tickFormatter={formatStrike}
        />
        <YAxis
          tick={AXIS}
          tickLine={false}
          axisLine={false}
          width={56}
          ticks={axisTicks(floor, ceiling, 4)}
          domain={[floor, ceiling]}
          tickFormatter={compactMoney}
        />
        <ReferenceLine y={0} stroke="var(--input)" />
        <ReferenceLine
          x={payoff.strike}
          stroke="var(--muted-foreground)"
          strokeDasharray="4 4"
          label={{ value: "Strike", position: "top", ...label }}
        />
        <Tooltip
          cursor={{ stroke: "var(--input)" }}
          isAnimationActive={false}
          content={({ active, payload }) => {
            const point = payload?.[0]?.payload as PayoffPoint | undefined;
            if (!active || !point) return null;
            return (
              <ChartTooltip
                title={`Stock at ${money(point.price)}`}
                rows={[
                  [
                    point.value >= 0 ? "Estimated profit" : "Estimated loss",
                    signedMoney(point.value),
                    `font-medium ${point.value >= 0 ? "text-gain" : "text-loss"}`,
                  ],
                ]}
              />
            );
          }}
        />
        <Area
          dataKey="value"
          type="linear"
          stroke={`url(#${id}-stroke)`}
          strokeWidth={2}
          fill={`url(#${id}-fill)`}
          baseValue={0}
          dot={false}
          activeDot={{ r: 4, fill: "var(--foreground)", stroke: "var(--card)", strokeWidth: 2 }}
          isAnimationActive={false}
        />
        <ReferenceDot
          x={payoff.strike}
          y={payoffAt(payoff, payoff.strike)}
          r={4}
          fill="var(--foreground)"
          stroke="var(--card)"
          strokeWidth={2}
        />
        {zero != null && (
          <ReferenceDot
            x={zero}
            y={0}
            r={5}
            fill="var(--card)"
            stroke="var(--foreground)"
            strokeWidth={2}
            label={{ value: `Breakeven ${money(zero)}`, position: "left", dy: -12, ...label }}
          />
        )}
      </AreaChart>
    </ResponsiveContainer>
  );
}

import { Card, Stat } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/feedback";
import { MISSING, money, quantity } from "@/lib/format";
import { statusInfo } from "@/lib/labels";
import { summarizePremium } from "@/lib/premium";
import type { Order } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Totals over every order, whatever the list below is filtered to. Undefined while loading. */
export function Summary({ orders, className }: { orders?: Order[]; className?: string }) {
  const count = (group: "filled" | "working") =>
    orders && quantity(orders.filter((row) => statusInfo(row.status).group === group).length);
  // The same sum as the chart's “All” range, so the two always agree.
  const premium = orders && summarizePremium(orders, "All");
  const stats = [
    { label: "Orders", value: orders && quantity(orders.length), hint: "All time, any status" },
    { label: "Filled", value: count("filled"), hint: "Completely filled" },
    { label: "Working", value: count("working"), hint: "Sent, not fully filled" },
    {
      label: "Estimated premium",
      value: premium && (premium.fills > 0 ? money(premium.total) : MISSING),
      hint: "All time, at limit price",
    },
  ];
  return (
    <Card aria-label="Order totals" className={cn("overflow-hidden", className)}>
      {/* One-pixel gaps over the divider color draw the dividers in every column count. */}
      <dl className="grid h-full grid-cols-2 gap-px bg-divider md:grid-cols-4 lg:auto-rows-fr lg:grid-cols-1">
        {stats.map(({ label, value, hint }) => (
          <Stat
            key={label}
            label={label}
            value={value ?? <Skeleton className="h-7 w-16" />}
            hint={hint}
            className="flex flex-col justify-center bg-card p-4 lg:px-(--card-padding)"
            valueClassName="text-stat"
          />
        ))}
      </dl>
    </Card>
  );
}

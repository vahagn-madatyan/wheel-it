import { OptionLabel, TickerMonogram } from "@/components/domain/contract";
import { StatusBadge } from "@/components/ui/badge";
import { money } from "@/lib/format";
import { actionLabel } from "@/lib/labels";
import { underlyingOf } from "@/lib/occ";
import type { Order } from "@/lib/types";

/** Two-line order summary, used in Dashboard activity and the mobile Ledger. */
export function OrderSummary({ order, when }: { order: Order; when: string }) {
  return (
    <>
      <TickerMonogram ticker={underlyingOf(order.symbol)} />
      <span className="block min-w-0 flex-1 text-left">
        <span className="flex items-baseline justify-between gap-3">
          <OptionLabel symbol={order.symbol} className="min-w-0 text-body font-medium text-balance" />
          <span className="num shrink-0 text-body font-medium">
            {money(order.sentLimitPrice ?? order.limitPrice)}
          </span>
        </span>
        <span className="mt-0.5 flex items-center justify-between gap-3">
          <span className="num min-w-0 text-secondary text-muted-foreground">
            {actionLabel(order.intentType)} · {when}
          </span>
          <StatusBadge status={order.status} className="shrink-0" />
        </span>
      </span>
    </>
  );
}

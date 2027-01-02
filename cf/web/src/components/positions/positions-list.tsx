import { TickerMonogram } from "@/components/domain/contract";
import { WheelStage } from "@/components/domain/wheel";
import { CloseAction, closeMessages, type CloseOrders } from "@/components/positions/close-orders";
import {
  contractName,
  legQuantity,
  legsOf,
  priceUnit,
  TimeLeft,
} from "@/components/positions/legs";
import { money } from "@/lib/format";
import { formatExpiry } from "@/lib/occ";
import type { Leg, WheelRow } from "@/lib/wheel";

/** Below 1360px: one divided row per stock. */
export function PositionsList({
  rows,
  now,
  close,
}: {
  rows: WheelRow[];
  now: number;
  close: CloseOrders;
}) {
  return (
    <ul className="mt-4 divide-y divide-divider border-t border-divider">
      {rows.map((row) => (
        <StockItem key={row.underlying} row={row} now={now} close={close} />
      ))}
    </ul>
  );
}

function StockItem({ row, now, close }: { row: WheelRow; now: number; close: CloseOrders }) {
  const messages = closeMessages(row, close);
  return (
    <li className="grid gap-4 px-(--card-padding) py-4 md:grid-cols-[1fr_auto]">
      <div className="flex min-h-9 items-center justify-between gap-3 md:min-h-11 md:justify-start">
        <div className="flex items-center gap-3">
          <TickerMonogram ticker={row.underlying} />
          <h3 className="text-body font-semibold">{row.underlying}</h3>
        </div>
        <WheelStage stage={row.stage} />
      </div>
      <ul className="space-y-3 md:col-span-2 md:row-start-2 md:space-y-2 md:pl-12">
        {legsOf(row).map((leg) => (
          <LegItem key={leg.symbol} leg={leg} now={now} />
        ))}
      </ul>
      <div className="empty:hidden">
        <CloseAction row={row} close={close} />
      </div>
      {messages.length > 0 && (
        <div className="space-y-3 text-secondary text-pretty text-muted-foreground md:col-span-2 md:pl-12">
          {messages}
        </div>
      )}
    </li>
  );
}

/** Two lines on phones. From 768px the same four pieces sit on one aligned line. */
function LegItem({ leg, now }: { leg: Leg; now: number }) {
  return (
    <li className="md:grid md:grid-cols-[13rem_1fr_auto_5rem] md:items-baseline md:gap-x-3">
      <div className="flex justify-between gap-4 md:contents">
        <p className="num text-body font-medium">
          {leg.contract
            ? `${contractName(leg)} · ${formatExpiry(leg.contract.expiry, new Date(now))}`
            : legQuantity(leg)}
        </p>
        <p className="num text-right text-body font-medium md:order-3">{money(leg.avgEntryPrice)}</p>
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-3 text-secondary text-muted-foreground md:contents">
        <p className="num flex flex-wrap items-center gap-x-1 md:order-1">
          {leg.contract && (
            <>
              <span>{legQuantity(leg)} ·</span>
              <TimeLeft expiry={leg.contract.expiry} now={now} />
            </>
          )}
        </p>
        <p className="text-right md:order-2">{averageLabel(leg)}</p>
      </div>
    </li>
  );
}

/** There are no column headings here, so the price says that it is the average entry. */
function averageLabel(leg: Leg): string {
  return leg.contract && leg.avgEntryPrice != null
    ? "avg premium per share"
    : `avg entry ${priceUnit(leg)}`;
}

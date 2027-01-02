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
import { Table, Td, Th } from "@/components/ui/table";
import { money } from "@/lib/format";
import { formatExpiry } from "@/lib/occ";
import type { Leg, WheelRow } from "@/lib/wheel";
import { cn } from "@/lib/utils";

/** From 1360px: one row group per stock, one line per holding. */
export function PositionsTable({
  rows,
  now,
  close,
}: {
  rows: WheelRow[];
  now: number;
  close: CloseOrders;
}) {
  return (
    <Table label="Holdings" className="mt-3 whitespace-nowrap">
      <thead>
        <tr>
          <Th>Stock</Th>
          <Th>Stage</Th>
          <Th>Holding</Th>
          <Th align="right">Quantity</Th>
          <Th align="right">Average entry</Th>
          <Th className="pl-10">Expiration</Th>
          <Th>
            <span className="sr-only">Close</span>
          </Th>
        </tr>
      </thead>
      {rows.map((row) => (
        <StockGroup key={row.underlying} row={row} now={now} close={close} />
      ))}
    </Table>
  );
}

function StockGroup({ row, now, close }: { row: WheelRow; now: number; close: CloseOrders }) {
  const legs = legsOf(row);
  const messages = closeMessages(row, close);
  // The stock and its stage line up with the first holding.
  const heading = cn("px-3 py-2 text-left", legs.length > 1 ? "align-top" : "align-middle");
  return (
    <tbody className="border-b border-divider last:border-b-0">
      {legs.map((leg, index) => (
        <tr key={leg.symbol}>
          {index === 0 && (
            <>
              <th
                scope="rowgroup"
                rowSpan={legs.length}
                className={cn(heading, "pl-(--card-padding) font-semibold")}
              >
                <span className="flex h-10 items-center gap-3">
                  <TickerMonogram ticker={row.underlying} />
                  {row.underlying}
                </span>
              </th>
              <td rowSpan={legs.length} className={heading}>
                <span className="flex h-10 items-center">
                  <WheelStage stage={row.stage} />
                </span>
              </td>
            </>
          )}
          <LegCells leg={leg} now={now} />
          {leg === row.shares && <td />}
          {leg === row.options[0] && (
            <td
              rowSpan={row.options.length}
              className="w-50 py-1.5 pr-(--card-padding) pl-3 align-middle"
            >
              <CloseAction row={row} close={close} />
            </td>
          )}
        </tr>
      ))}
      {messages.length > 0 && (
        <tr>
          <td
            colSpan={7}
            className="space-y-3 pt-1 pr-(--card-padding) pb-4 pl-[calc(var(--card-padding)+48px)] text-secondary whitespace-normal text-muted-foreground"
          >
            {messages}
          </td>
        </tr>
      )}
    </tbody>
  );
}

function LegCells({ leg, now }: { leg: Leg; now: number }) {
  return (
    <>
      {/* `first:pl-3`: on a stock's second line this cell comes first but is not at the card edge. */}
      <Td className="num font-medium first:pl-3">{contractName(leg)}</Td>
      <Td align="right">{legQuantity(leg)}</Td>
      <Td align="right">
        <span className="block font-medium">{money(leg.avgEntryPrice)}</span>
        <span className="block text-caption text-muted-foreground">{priceUnit(leg)}</span>
      </Td>
      <Td className="num pl-10 last:pr-3">
        {leg.contract ? (
          <>
            <span className="block">{formatExpiry(leg.contract.expiry, new Date(now))}</span>
            <span className="block text-caption text-muted-foreground">
              <TimeLeft expiry={leg.contract.expiry} now={now} />
            </span>
          </>
        ) : (
          <span className="text-muted-foreground">None</span>
        )}
      </Td>
    </>
  );
}

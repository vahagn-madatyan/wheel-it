import { workingOrders } from "@/components/kill-switch/orders";
import { CopyableId, OptionLabel } from "@/components/domain/contract";
import { Disclosure } from "@/components/ui/collapsible";
import { Alert, ReasonList } from "@/components/ui/feedback";
import { plural } from "@/lib/format";
import { actionLabel, reasonText } from "@/lib/labels";
import { optionLabel } from "@/lib/occ";
import type { Resource } from "@/lib/resource";
import type { KillSwitchResult, Order, OrdersResponse } from "@/lib/types";

const REFUSED = /^broker cancel failed: (\d{3})/;

/** What stopping did to open orders. The server reports errors without naming the order. */
export function StopOutcome({
  result,
  orders,
}: {
  result: KillSwitchResult;
  orders: Resource<OrdersResponse>;
}) {
  const canceled = result.canceled ?? [];
  const errors = result.cancel_errors ?? [];
  const ledger = orders.error ? [] : (orders.data?.orders ?? []);
  const canceledOrders = ledger.filter((order) => canceled.includes(order.clientOrderId));
  const count = plural(canceled.length, "working order");
  const canceledText = `${count} ${canceled.length === 1 ? "was" : "were"} canceled`;
  if (errors.length === 0) {
    return (
      <Alert
        data-testid="stop-outcome"
        title={canceled.length === 0 ? "There were no working orders to cancel" : canceledText}
      >
        {canceled.length > 0 && (
          <>
            <OrderList orders={canceledOrders} />
            <OrderIds ledger={ledger} canceled={canceled} />
          </>
        )}
      </Alert>
    );
  }

  // A failure to list open orders is the only error and cancels nothing. Otherwise there is one per order.
  const perOrder = canceled.length > 0 || errors.length > 1 || REFUSED.test(errors[0]!);
  const working = workingOrders(ledger).filter((order) => !canceled.includes(order.clientOrderId));
  return (
    <Alert
      tone="danger"
      data-testid="stop-outcome"
      title={
        perOrder
          ? `${plural(errors.length, "order")} could not be canceled`
          : "Working orders may not be canceled"
      }
    >
      <div className="space-y-1">
        <p>
          {perOrder && errors.length === 1
            ? "It can still fill. Find it in Alpaca and cancel it there."
            : "They can still fill. Check your open orders in Alpaca and cancel them there."}
        </p>
        <ReasonList reasons={[...new Set(errors.map(cancelError))]} />
        {canceled.length > 0 && <p>{canceledText}.</p>}
      </div>
      {working.length > 0 && (
        <>
          <p className="mt-4 font-semibold text-foreground">Still working</p>
          <OrderList orders={working} />
        </>
      )}
      <OrderIds ledger={ledger} working={working} canceled={canceled} />
    </Alert>
  );
}

function cancelError(raw: string): string {
  const code = REFUSED.exec(raw)?.[1];
  return code ? `Alpaca did not accept the cancellation (error ${code}).` : reasonText(raw);
}

/** Readable orders, one per line. */
export function OrderList({ orders }: { orders: Order[] }) {
  if (orders.length === 0) return null;
  return (
    <ul className="divide-y divide-divider">
      {orders.map((order) => (
        <li key={order.clientOrderId} className="py-2">
          <OptionLabel
            symbol={order.symbol}
            className="block text-body font-medium text-foreground"
          />
          <span className="num block text-secondary text-muted-foreground">
            {actionLabel(order.intentType)} · {plural(order.qty, "contract")}
          </span>
        </li>
      ))}
    </ul>
  );
}

function OrderIds({
  ledger,
  working = [],
  canceled,
}: {
  ledger: Order[];
  working?: Order[];
  canceled: string[];
}) {
  const ids = [
    ...working.map((order) => ({
      label: `${optionLabel(order.symbol)}, still working`,
      value: order.brokerOrderId ?? order.clientOrderId,
    })),
    ...canceled.map((value) => {
      const order = ledger.find((row) => row.clientOrderId === value);
      return { label: order ? `${optionLabel(order.symbol)}, canceled` : "Canceled order", value };
    }),
  ];
  if (ids.length === 0) return null;
  return (
    <Disclosure label="Order IDs" className="-mb-2">
      {ids.map(({ label, value }) => (
        <CopyableId key={value} label={label} value={value} className="py-1 text-foreground" />
      ))}
    </Disclosure>
  );
}

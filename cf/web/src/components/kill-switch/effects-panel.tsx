import { Ban, Briefcase, Hourglass, ListX, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { OrderList } from "@/components/kill-switch/stop-outcome";
import { Card, CardHeader } from "@/components/ui/card";
import { plural } from "@/lib/format";
import type { Order } from "@/lib/types";

/**
 * What stopping means for orders and holdings. `working` is undefined while the ledger is
 * loading and null when it cannot be read.
 */
export function EffectsPanel({
  stopped,
  working,
  listWorking,
}: {
  stopped: boolean;
  working: Order[] | null | undefined;
  /** Name the orders that are still open, unless an alert already does. */
  listWorking: boolean;
}) {
  return (
    <Card aria-labelledby="effects">
      <CardHeader
        id="effects"
        title={stopped ? "While trading is stopped" : "What stopping does"}
      />
      <ul className="mt-2 divide-y divide-divider">
        <Effect icon={Ban} title="New proposals are refused">
          This includes proposals to close a position.
        </Effect>
        {stopped ? (
          <StillWorking working={working} listed={listWorking} />
        ) : (
          <Effect icon={ListX} title="Working orders are canceled">
            {working?.length
              ? `${plural(working.length, "Wheel order")} now, and any open orders placed outside Wheel.`
              : "Any open orders on this Alpaca paper account, including ones placed outside Wheel."}
          </Effect>
        )}
        <Effect icon={Hourglass} title="Approved orders are not sent">
          {stopped
            ? "One you already approved can still be sent if trading resumes before it expires."
            : "Orders to review stay in Approvals until they expire."}
        </Effect>
        <Effect icon={Briefcase} title="Positions stay open">
          Shares and sold options are not closed.
        </Effect>
      </ul>
    </Card>
  );
}

/** Stopping can miss orders, and an automatic stop never cancels any, so this reads the ledger. */
function StillWorking({
  working,
  listed,
}: {
  working: Order[] | null | undefined;
  listed: boolean;
}) {
  if (!working) {
    return (
      <Effect icon={ListX} title="Working orders">
        {working === undefined
          ? "Checking the ledger."
          : "The ledger is unavailable. Check Alpaca for open orders."}
      </Effect>
    );
  }
  if (working.length === 0) {
    return (
      <Effect icon={ListX} title="No orders are working">
        The ledger shows nothing open at Alpaca.
      </Effect>
    );
  }
  return (
    <Effect
      icon={ListX}
      title={`${plural(working.length, "order")} still working`}
      extra={listed && <OrderList orders={working} />}
    >
      {working.length === 1
        ? "It can still fill. You can cancel it in Alpaca."
        : "They can still fill. You can cancel them in Alpaca."}
    </Effect>
  );
}

function Effect({
  icon: Icon,
  title,
  children,
  extra,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <li className="flex min-h-16 items-start gap-3 px-(--card-padding) py-3.5">
      <Icon
        aria-hidden
        className="mt-0.5 size-5 shrink-0 stroke-[1.75] text-muted-foreground lg:mt-px lg:size-[18px]"
      />
      <div className="min-w-0 flex-1">
        <h3 className="text-body font-medium">{title}</h3>
        <p className="mt-0.5 text-secondary text-pretty text-muted-foreground">{children}</p>
        {extra && <div className="mt-2">{extra}</div>}
      </div>
    </li>
  );
}

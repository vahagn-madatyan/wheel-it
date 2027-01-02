import { memo, type ReactNode } from "react";
import { isClosing } from "@/components/approvals/model";
import { PayoffChart } from "@/components/charts/payoff-chart";
import { Stat } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/feedback";
import { money, signedMoney } from "@/lib/format";
import { underlyingOf } from "@/lib/occ";
import { CONTRACT_SIZE, payoffFromOrder } from "@/lib/payoff";
import { cn } from "@/lib/utils";

interface Inputs {
  symbol: string | null;
  intentType: string | null;
  limitPrice: number | null;
  qty: number | null;
  entryPrice: number | null;
  /** Reads positions again after a failure. */
  retry: (() => void) | undefined;
}

/**
 * The payoff chart, or why there is none. On phones it folds away when several orders are waiting.
 * Takes plain values and is memoized, so the countdown does not redraw the chart every second.
 */
export const OrderPayoff = memo(function OrderPayoff({
  loading,
  foldable,
  defaultOpen,
  ...inputs
}: Inputs & { loading: boolean; foldable: boolean; defaultOpen: boolean }) {
  if (loading) {
    return (
      <div className="space-y-3 pt-3 pb-4 md:py-0">
        <Skeleton className="h-5 w-60" />
        <Skeleton className="h-52 w-full" />
      </div>
    );
  }
  if (isClosing(inputs.intentType)) return <ClosingEstimate {...inputs} />;
  const payoff = payoffFromOrder({ ...inputs, costBasis: inputs.entryPrice });
  if (!payoff) return <MissingEstimate {...inputs} />;
  return (
    <Disclosure
      label="What you could make or lose"
      defaultOpen={defaultOpen}
      triggerClassName={cn("md:hidden", !foldable && "hidden")}
      contentClassName={cn(
        "pt-2 pb-4 md:py-0 md:data-[state=closed]:block",
        !foldable && "pt-3 data-[state=closed]:block",
      )}
    >
      <PayoffChart payoff={payoff} />
    </Disclosure>
  );
});

/** A closing order has no payoff at expiration, only what the option sold for and costs now. */
function ClosingEstimate({ limitPrice, qty, entryPrice, retry }: Inputs) {
  const known = limitPrice != null && qty != null && entryPrice != null;
  const result = known ? (entryPrice - limitPrice) * CONTRACT_SIZE * qty : 0;
  return (
    <Panel title="Closes your position" retry={retry}>
      This buys back the contracts you sold. The position ends when the whole order fills.
      {entryPrice == null &&
        " The price you sold at is not available, so there is no profit estimate."}
      {known && (
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-foreground md:grid-cols-3">
          <Stat label="Sold at" value={money(entryPrice)} />
          <Stat label="Buy back at" value={`${money(limitPrice)} or less`} />
          <Stat
            label={result < 0 ? "Estimated loss" : "Estimated profit"}
            value={signedMoney(result)}
            hint="On these contracts, before fees"
            valueClassName={result < 0 ? "text-loss" : "text-gain"}
            className="col-span-2 md:col-span-1"
          />
        </dl>
      )}
    </Panel>
  );
}

function MissingEstimate({ symbol, intentType, limitPrice, qty, entryPrice, retry }: Inputs) {
  const needsShares = intentType === "sell_call" && entryPrice == null;
  const missing = [
    limitPrice == null && "limit price",
    qty == null && "quantity",
    needsShares && `average entry price of your ${underlyingOf(symbol)} shares`,
  ].filter(Boolean);
  return (
    <Panel title="No profit or loss estimate" retry={needsShares ? retry : undefined}>
      {missing.length > 0
        ? `It needs the ${missing.join(" and the ")}, which is not available right now.`
        : "This contract could not be read."}
    </Panel>
  );
}

function Panel({
  title,
  retry,
  children,
}: {
  title: string;
  retry: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <div className="pt-3 pb-4 md:py-0">
      <h3 className="text-body font-semibold">{title}</h3>
      <div className="mt-0.5 text-secondary text-pretty text-muted-foreground">{children}</div>
      {retry && (
        <Button variant="outline" className="mt-3" onClick={retry}>
          Retry
        </Button>
      )}
    </div>
  );
}

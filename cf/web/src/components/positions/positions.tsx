"use client";

import { Briefcase, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { CopyableId } from "@/components/domain/contract";
import { PageHeader } from "@/components/domain/page-header";
import { useCloseOrders } from "@/components/positions/close-orders";
import { legsOf } from "@/components/positions/legs";
import { PositionsList } from "@/components/positions/positions-list";
import { PositionsSkeleton } from "@/components/positions/positions-skeleton";
import { PositionsSummary } from "@/components/positions/positions-summary";
import { PositionsTable } from "@/components/positions/positions-table";
import { useTradingState } from "@/components/shell/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/collapsible";
import { Alert, EmptyState, FailureAlert } from "@/components/ui/feedback";
import { useMediaQuery, useNow } from "@/lib/hooks";
import { optionLabel } from "@/lib/occ";
import { refresh, usePolling, useResource } from "@/lib/resource";
import type { PositionsResponse } from "@/lib/types";
import { mergePositions, type WheelRow } from "@/lib/wheel";

/** Orders fill while this page is open, so holdings are re-read every minute. */
const POLL = ["/api/positions"] as const;

const HOW_CLOSING_WORKS =
  "Propose close asks to buy back an option you sold, all contracts at once. The server picks the contract and limit price. Nothing is sent until you approve it.";

const CLOSING_NOTE = {
  loading: HOW_CLOSING_WORKS,
  enabled: HOW_CLOSING_WORKS,
  stopped: "Propose close is off while trading is stopped.",
};

export function Positions() {
  return (
    <div data-testid="positions">
      <PageHeader title="Positions" />
      <PositionsBody />
    </div>
  );
}

function PositionsBody() {
  const positions = useResource<PositionsResponse>("/api/positions");
  const now = useNow(1000);
  usePolling(POLL, 60_000);
  if (positions.loading) return <PositionsSkeleton />;

  const rows = mergePositions(positions.data?.positions ?? [], positions.data?.wheel_state ?? {});
  const stale = Boolean(positions.error);
  if (stale && rows.length === 0) {
    return (
      <FailureAlert
        tone="warning"
        title="Positions are unavailable"
        error={positions.error}
        retry={positions.reload}
        retrying={positions.fetching}
      />
    );
  }
  if (rows.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={Briefcase}
          title="No open positions"
          action={
            <Button asChild>
              <Link href="/screener">Screen stocks</Link>
            </Button>
          }
          className="py-16"
        >
          The wheel starts with a cash-secured put. Once one fills, it shows up here.
        </EmptyState>
      </Card>
    );
  }
  return (
    <div className="grid gap-6 lg:gap-8">
      {stale ? (
        <FailureAlert
          tone="warning"
          title="Positions could not be refreshed"
          error={positions.error}
          retry={positions.reload}
          retrying={positions.fetching}
        >
          <p className="mt-1">
            These are the last positions that loaded, and they may have changed. Propose close is
            off until they reload.
          </p>
        </FailureAlert>
      ) : (
        <PositionsSummary rows={rows} now={now} />
      )}
      <Holdings rows={rows} now={now} stale={stale} />
    </div>
  );
}

function Holdings({ rows, now, stale }: { rows: WheelRow[]; now: number; stale: boolean }) {
  const trading = useTradingState().state;
  // The seven columns need this much room beside the sidebar.
  const wide = useMediaQuery("(min-width: 1360px)");
  const close = useCloseOrders({ now, disabled: stale || trading !== "enabled" });
  const closable = !stale && rows.some((row) => row.canClose);
  const Layout = wide ? PositionsTable : PositionsList;
  return (
    <Card aria-labelledby="holdings">
      <CardHeader
        id="holdings"
        title="Holdings"
        description={closable && trading !== "unknown" ? CLOSING_NOTE[trading] : undefined}
        action={
          stale ? (
            <span className="flex h-11 items-center">
              <Badge tone="warning" icon={TriangleAlert}>
                Out of date
              </Badge>
            </span>
          ) : undefined
        }
      />
      {closable && trading === "unknown" && (
        <CardBody className="pb-0">
          <Alert
            tone="warning"
            title="Trading status is unavailable"
            action={
              <Button variant="outline" onClick={() => void refresh("/api/kill-switch")}>
                Check again
              </Button>
            }
          >
            Propose close is off until the status loads.
          </Alert>
        </CardBody>
      )}
      <Layout rows={rows} now={now} close={close} />
      <ContractSymbols rows={rows} />
    </Card>
  );
}

function ContractSymbols({ rows }: { rows: WheelRow[] }) {
  const options = rows.flatMap(legsOf).filter((leg) => leg.contract);
  if (options.length === 0) return null;
  return (
    <Disclosure
      label="Contract symbols"
      className="border-t border-divider px-(--card-padding) py-1.5"
      contentClassName="grid gap-x-8 gap-y-2 pb-3 md:grid-cols-2 lg:grid-cols-3"
    >
      {options.map((leg) => (
        <CopyableId key={leg.symbol} label={optionLabel(leg.symbol)} value={leg.symbol} />
      ))}
    </Disclosure>
  );
}

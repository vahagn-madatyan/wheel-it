"use client";

import {
  CircleCheck,
  CircleHelp,
  OctagonPause,
  Play,
  RotateCw,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { PageHeader } from "@/components/domain/page-header";
import { EffectsPanel } from "@/components/kill-switch/effects-panel";
import { workingOrders } from "@/components/kill-switch/orders";
import { ResumeDialog, StopDialog } from "@/components/kill-switch/reason-dialog";
import { StopOutcome } from "@/components/kill-switch/stop-outcome";
import { useTradingState } from "@/components/shell/status";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Loading, ReasonList, Skeleton } from "@/components/ui/feedback";
import { errorMessages } from "@/lib/api";
import { AUTOMATIC_STOP, explain } from "@/lib/labels";
import { usePolling, useResource } from "@/lib/resource";
import type { KillSwitchResponse, KillSwitchResult, OrdersResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

const LEDGER = ["/api/orders"];

export function KillSwitch() {
  const { state, scope } = useTradingState();
  const orders = useResource<OrdersResponse>("/api/orders");
  usePolling(LEDGER, 30_000);
  const [dialog, setDialog] = useState<"stop" | "resume" | null>(null);
  /** The last confirmed change. `stop` holds what happened to open orders. */
  const [change, setChange] = useState<{ stop: KillSwitchResult | null } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that opened the dialog is gone after a change, so focus lands on the new state.
  useEffect(() => {
    if (!change) return;
    heading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [change]);
  const stop = change?.stop ?? null;
  const working = orders.error ? null : orders.data && workingOrders(orders.data.orders);
  const close = (open: boolean) => !open && setDialog(null);
  return (
    <div data-testid="kill-switch" className="max-w-[960px]">
      <PageHeader
        title="Kill switch"
        description="Stop all trading on this paper account at once."
      />
      <div className="grid gap-6 lg:gap-8">
        {stop && <StopOutcome result={stop} orders={orders} />}
        <StatePanel
          heading={heading}
          onStop={() => setDialog("stop")}
          onResume={() => setDialog("resume")}
        />
        <EffectsPanel
          stopped={state === "stopped"}
          working={working}
          listWorking={!stop?.cancel_errors?.length}
        />
      </div>
      <StopDialog
        already={scope === "global"}
        open={dialog === "stop"}
        onOpenChange={close}
        onDone={(result) => setChange({ stop: result })}
      />
      <ResumeDialog
        open={dialog === "resume"}
        onOpenChange={close}
        onDone={() => setChange({ stop: null })}
      />
    </div>
  );
}

function StatePanel({
  heading,
  onStop,
  onResume,
}: {
  heading: Ref<HTMLHeadingElement>;
  onStop: () => void;
  onResume: () => void;
}) {
  const { state } = useTradingState();
  const status = useResource<KillSwitchResponse>("/api/kill-switch");
  if (state === "loading") return <StateSkeleton />;

  const stopButton = (label: string) => (
    <Button variant="danger-outline" size="lg" onClick={onStop} data-testid="kill-trip">
      <OctagonPause aria-hidden />
      {label}
    </Button>
  );
  if (state === "enabled") {
    return (
      <StateCard
        heading={heading}
        icon={CircleCheck}
        mark="bg-gain-soft text-gain"
        title="Trading enabled"
        action={stopButton("Stop trading")}
      >
        New proposals are accepted, and orders you approve are sent to Alpaca.
      </StateCard>
    );
  }
  if (state === "unknown") {
    return (
      <StateCard
        heading={heading}
        icon={CircleHelp}
        mark="bg-warning-soft text-warning"
        title="Status unavailable"
        action={
          <>
            <Button variant="outline" size="lg" pending={status.fetching} onClick={status.reload}>
              {!status.fetching && <RotateCw aria-hidden />}
              Retry
            </Button>
            {stopButton("Stop trading")}
          </>
        }
      >
        <p>Trading may be on or off. You can still stop it.</p>
        <ReasonList reasons={explain(errorMessages(status.error)).reasons} className="mt-1" />
      </StateCard>
    );
  }

  const account = status.data?.accounts?.find((row) => row.kill_switch);
  const server = status.data?.global?.tripped === true;
  const reason = account ? account.reason : status.data?.global?.reason;
  // Written by the server when it stops trading by itself.
  const automatic = reason === AUTOMATIC_STOP;
  return (
    <StateCard
      heading={heading}
      icon={OctagonPause}
      mark="bg-loss-soft text-loss"
      title="Trading stopped"
      action={
        server ? (
          !account && stopButton("Stop this account too")
        ) : (
          <Button variant="outline" size="lg" onClick={onResume} data-testid="kill-clear">
            <Play aria-hidden />
            Resume trading
          </Button>
        )
      }
    >
      {automatic ? (
        <p>
          The daily loss limit was reached. If you resume while the loss is over the limit, the next
          proposal stops trading again.
        </p>
      ) : (
        <p className="break-words">
          Reason: <span className="text-foreground">{reason || "none given"}</span>
        </p>
      )}
      {server && (
        <p className="mt-1">
          Every account on this server is stopped. Resuming this one would not restart trading:
          whoever runs the server has to lift the stop.
          {!account && " Stopping this account too cancels its working orders."}
        </p>
      )}
    </StateCard>
  );
}

function StateCard({
  heading,
  icon: Icon,
  mark,
  title,
  children,
  action,
}: {
  heading: Ref<HTMLHeadingElement>;
  icon: LucideIcon;
  mark: string;
  title: string;
  children: ReactNode;
  action: ReactNode;
}) {
  return (
    <Card aria-labelledby="state">
      <CardBody className="flex flex-col gap-5 md:flex-row md:items-center md:gap-6">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <span
            className={cn("flex size-12 shrink-0 items-center justify-center rounded-[14px]", mark)}
          >
            <Icon aria-hidden className="size-6 stroke-[1.75]" />
          </span>
          <div className="min-w-0">
            <h2
              ref={heading}
              id="state"
              tabIndex={-1}
              data-testid="kill-state"
              className="text-stat outline-none"
            >
              {title}
            </h2>
            <div className="mt-1 text-body text-pretty text-muted-foreground">{children}</div>
          </div>
        </div>
        {action && <div className="grid gap-3 md:flex md:shrink-0">{action}</div>}
      </CardBody>
    </Card>
  );
}

function StateSkeleton() {
  return (
    <Card>
      <CardBody>
        <Loading
          label="Loading trading status"
          className="flex flex-col gap-5 md:flex-row md:items-center md:gap-6"
        >
          <div className="flex flex-1 items-start gap-4">
            <Skeleton className="size-12 rounded-[14px]" />
            <div className="min-w-0 flex-1">
              <Skeleton className="h-7 w-40" />
              <Skeleton className="mt-1.5 h-4 w-full max-w-96" />
            </div>
          </div>
          <Skeleton className="h-12 rounded-control md:w-40" />
        </Loading>
      </CardBody>
    </Card>
  );
}

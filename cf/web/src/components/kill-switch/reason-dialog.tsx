import { useEffect, useState, type ReactNode } from "react";
import { heldOrders } from "@/components/kill-switch/orders";
import { OptionLabel } from "@/components/domain/contract";
import { useTradingState } from "@/components/shell/status";
import { Button } from "@/components/ui/button";
import { Alert, FailureAlert } from "@/components/ui/feedback";
import { Field, Textarea } from "@/components/ui/field";
import { ConfirmDialog } from "@/components/ui/sheet";
import { setKillSwitch } from "@/lib/actions";
import { plural } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import { useResource } from "@/lib/resource";
import type { ApprovalsResponse, KillSwitchResult, OrdersResponse } from "@/lib/types";

const SUGGESTIONS = ["Unexpected prices", "Something looks wrong", "Taking a break"];

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (result: KillSwitchResult) => void;
}

/** `already` is a server-wide stop: it blocks trading but leaves this account's orders working. */
export function StopDialog({ already, ...props }: DialogProps & { already: boolean }) {
  return (
    <ReasonDialog
      {...props}
      stopping
      title={already ? "Stop this account too?" : "Stop trading?"}
      description={
        already
          ? "Working orders on this paper account will be canceled. It stays stopped after the server-wide stop ends."
          : "New proposals will be refused and working orders on this paper account will be canceled. Positions stay open."
      }
      hint="Required. It is shown on every page until you resume."
      suggestions={SUGGESTIONS}
    />
  );
}

export function ResumeDialog(props: DialogProps) {
  return (
    <ReasonDialog
      {...props}
      stopping={false}
      title="Resume trading?"
      description="New proposals will be accepted again. Canceled orders do not come back."
      hint="Required. The server does not save this one."
    >
      <HeldOrders />
    </ReasonDialog>
  );
}

/** Closes only when the server confirms. Pending and failed requests keep the dialog up. */
function ReasonDialog({
  open,
  onOpenChange,
  onDone,
  stopping,
  title,
  description,
  hint,
  suggestions = [],
  children,
}: DialogProps & {
  stopping: boolean;
  title: string;
  description: string;
  hint: string;
  suggestions?: string[];
  children?: ReactNode;
}) {
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (!open) return;
    setReason("");
    setError(null);
  }, [open]);

  async function submit() {
    setPending(true);
    setError(null);
    try {
      onDone(await setKillSwitch(stopping, reason));
      onOpenChange(false);
    } catch (failure) {
      setError(failure);
    } finally {
      setPending(false);
    }
  }

  const action = stopping ? "Stop trading" : "Resume trading";
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      pending={pending}
      title={title}
      description={description}
      data-testid="kill-dialog"
      confirm={
        <Button
          variant={stopping ? "danger" : "primary"}
          pending={pending}
          disabled={!reason.trim()}
          onClick={submit}
          data-testid="kill-confirm"
        >
          {pending ? (stopping ? "Stopping" : "Resuming") : action}
        </Button>
      }
    >
      {children}
      <Field label="Reason" hint={hint} className="mt-5">
        {(control) => (
          <Textarea
            {...control}
            required
            rows={2}
            value={reason}
            disabled={pending}
            onChange={(event) => setReason(event.target.value)}
            data-testid="kill-reason"
          />
        )}
      </Field>
      {suggestions.length > 0 && (
        <div role="group" aria-label="Common reasons" className="mt-3 flex flex-wrap gap-2">
          {suggestions.map((text) => (
            <Button
              key={text}
              variant="outline"
              className="px-3 text-secondary font-medium"
              disabled={pending}
              onClick={() => setReason(text)}
            >
              {text}
            </Button>
          ))}
        </div>
      )}
      {error != null && <FailedRequest stopping={stopping} error={error} />}
    </ConfirmDialog>
  );
}

/** The request may have worked even though the answer failed, so this reports the fresh status. */
function FailedRequest({ stopping, error }: { stopping: boolean; error: unknown }) {
  const { state } = useTradingState();
  const title = {
    loading: "The request failed",
    unknown: stopping ? "Trading may not be stopped" : "Trading may not have resumed",
    enabled: stopping ? "Trading is still enabled" : "Trading is enabled, but the request failed",
    stopped: stopping ? "Trading is stopped, but the request failed" : "Trading is still stopped",
  }[state];
  return (
    <div ref={reveal} className="mt-5">
      <FailureAlert title={title} error={error} hideFix>
        {stopping && state === "stopped" && (
          <p className="mt-1">Some orders may still be working. Check them in Alpaca.</p>
        )}
        {state === "unknown" && <p className="mt-1">The current status is unavailable.</p>}
      </FailureAlert>
    </div>
  );
}

/** The sheet scrolls on short screens, so a new error is brought into view. */
function reveal(node: HTMLDivElement | null) {
  node?.scrollIntoView({ block: "nearest" });
}

function HeldOrders() {
  const orders = useResource<OrdersResponse>("/api/orders");
  const approvals = useResource<ApprovalsResponse>("/api/approvals");
  const now = useNow(1000);
  if (orders.loading || approvals.loading) return null;
  if (orders.error || approvals.error) {
    return (
      <Alert tone="warning" className="mt-4" title="Approved orders could not be checked">
        An order you approved can be sent once you resume, until its approval expires.
      </Alert>
    );
  }
  const held = heldOrders(orders.data?.orders ?? [], approvals.data?.approvals ?? [], now);
  if (held.length === 0) return null;
  return (
    <Alert
      tone="warning"
      className="mt-4"
      title={`${plural(held.length, "approved order")} can be sent once you resume`}
    >
      <ul className="space-y-1">
        {held.map((order) => (
          <li key={order.clientOrderId}>
            <OptionLabel symbol={order.symbol} />
          </li>
        ))}
      </ul>
    </Alert>
  );
}

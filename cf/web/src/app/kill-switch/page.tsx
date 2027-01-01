"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card } from "@/components/ui";
import { apiJson } from "@/lib/api";

export default function KillSwitchPage() {
  const [tripped, setTripped] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"trip" | "clear" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const data = await apiJson<{
      tripped: boolean;
      accounts: Array<{ kill_switch: boolean; reason: string | null }>;
      global: { reason: string | null };
    }>("/api/kill-switch");
    setTripped(Boolean(data.tripped));
    setReason(data.accounts.find((row) => row.kill_switch)?.reason ?? data.global.reason);
  }, []);

  useEffect(() => {
    load().catch((err: Error) => setError(err.message));
  }, [load]);

  async function confirm() {
    setError(null);
    try {
      await apiJson("/api/kill-switch", {
        method: "POST",
        body: JSON.stringify({
          tripped: dialog === "trip",
          reason: "manual kill switch",
        }),
      });
      setDialog(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kill switch failed");
    }
  }

  return (
    <div className="space-y-4" data-testid="kill-switch">
      <h1 className="text-2xl font-semibold">Kill switch</h1>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Card className={tripped ? "border-destructive" : ""}>
        <div className="text-sm text-muted-foreground">State</div>
        <div className="text-2xl font-semibold" data-testid="kill-state">
          {tripped ? "Tripped" : "Clear"}
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          Reason: {reason || "none"}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          Tripping cancels open working orders on this paper account.
        </p>
        {tripped ? (
          <Button className="mt-4" data-testid="kill-clear" onClick={() => setDialog("clear")}>
            Clear kill switch
          </Button>
        ) : (
          <Button className="mt-4" variant="danger" data-testid="kill-trip" onClick={() => setDialog("trip")}>
            Trip kill switch
          </Button>
        )}
      </Card>
      {dialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" data-testid="kill-dialog">
          <Card className="w-full max-w-md">
            <h2 className="text-lg font-semibold">
              {dialog === "trip" ? "Trip the kill switch?" : "Clear the kill switch?"}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {dialog === "trip"
                ? "New proposals will be refused and working orders will be canceled."
                : "Trading proposals can be queued again after you clear."}
            </p>
            <div className="mt-4 flex gap-2">
              <Button data-testid="kill-confirm" variant={dialog === "trip" ? "danger" : "primary"} onClick={confirm}>
                Confirm
              </Button>
              <Button variant="secondary" onClick={() => setDialog(null)}>Cancel</Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

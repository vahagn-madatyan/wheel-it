"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card } from "@/components/ui";
import { ApiError, apiJson } from "@/lib/api";
import { money } from "@/lib/utils";

interface Approval {
  approval_id: string;
  status: string;
  symbol: string | null;
  intent_type: string | null;
  limit_price: number | null;
  expires_at: string;
  reasons?: string[];
}

function countdown(expiresAt: string, now: number): string {
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return "expired";
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function ApprovalsPage() {
  const [rows, setRows] = useState<Approval[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    const data = await apiJson<{ approvals: Approval[] }>("/api/approvals");
    setRows(data.approvals ?? []);
  }, []);

  useEffect(() => {
    load().catch((err: Error) => setError(err.message));
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function decide(id: string, action: "approve" | "reject") {
    setError(null);
    try {
      await apiJson(`/api/approvals/${id}/${action}`, { method: "POST" });
      await load();
    } catch (err) {
      if (err instanceof ApiError) {
        setError([err.message, ...err.reasons].filter(Boolean).join(" · "));
      } else {
        setError("Decision failed");
      }
    }
  }

  const pending = rows.filter((row) => row.status === "pending");

  return (
    <div className="space-y-4" data-testid="approvals">
      <h1 className="text-2xl font-semibold">Approvals</h1>
      <p className="text-sm text-muted-foreground">
        Every paper order waits here. Approve or reject by id. Nothing is sent before you decide.
      </p>
      {error && (
        <Card className="border-destructive text-sm text-destructive" data-testid="approval-error">
          {error}
        </Card>
      )}
      {pending.length === 0 && <p className="text-sm text-muted-foreground">No pending proposals.</p>}
      {pending.map((row) => (
        <Card key={row.approval_id} data-testid={`approval-${row.approval_id}`}>
          <div className="font-medium">{row.intent_type} {row.symbol}</div>
          <div className="text-sm text-muted-foreground">
            Server limit {money(row.limit_price)}
          </div>
          <div className="mt-1 text-sm" data-testid="expiry-countdown">
            Expires in {countdown(row.expires_at, now)}
          </div>
          {(row.reasons ?? []).length > 0 && (
            <p className="mt-2 text-sm text-destructive" data-testid="approval-reasons">
              {row.reasons?.join(" · ")}
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <Button data-testid={`approve-${row.approval_id}`} onClick={() => decide(row.approval_id, "approve")}>
              Approve
            </Button>
            <Button variant="secondary" onClick={() => decide(row.approval_id, "reject")}>
              Reject
            </Button>
          </div>
        </Card>
      ))}
    </div>
  );
}

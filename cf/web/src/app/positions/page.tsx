"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card } from "@/components/ui";
import { apiJson } from "@/lib/api";

interface Position {
  symbol: string;
  qty: number;
  avgEntryPrice: number;
  assetClass: string;
}

export default function PositionsPage() {
  const [positions, setPositions] = useState<Position[]>([]);
  const [wheel, setWheel] = useState<Record<string, { type: string; positions?: Array<{ symbol: string; type: string; qty: number }> }>>({});
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const data = await apiJson<{ positions: Position[]; wheel_state: typeof wheel }>("/api/positions");
    setPositions(data.positions ?? []);
    setWheel(data.wheel_state ?? {});
  }, []);

  useEffect(() => {
    load().catch((err: Error) => setError(err.message));
  }, [load]);

  async function closeShort(underlying: string) {
    setError(null);
    try {
      const result = await apiJson<{ status: string }>("/api/proposals", {
        method: "POST",
        body: JSON.stringify({ underlying, choice: "close_position" }),
      });
      setMessage(`Close proposal ${result.status}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Close failed");
    }
  }

  return (
    <div className="space-y-4" data-testid="positions">
      <h1 className="text-2xl font-semibold">Positions</h1>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {message && <p className="text-sm text-primary">{message}</p>}
      {positions.map((pos) => (
        <Card key={pos.symbol}>
          <div className="font-medium">{pos.symbol}</div>
          <div className="text-sm text-muted-foreground">
            qty {pos.qty} · avg {pos.avgEntryPrice} · {pos.assetClass}
          </div>
        </Card>
      ))}
      {Object.entries(wheel).map(([underlying, state]) => (
        <Card key={underlying}>
          <div className="font-medium">{underlying}</div>
          <div className="text-sm text-muted-foreground">{state.type}</div>
          {(state.positions ?? []).map((leg) => (
            <div key={leg.symbol} className="text-xs text-muted-foreground">{leg.symbol} · {leg.qty}</div>
          ))}
          {(state.positions ?? []).some((leg) => leg.qty < 0) && (
            <Button className="mt-3" variant="secondary" onClick={() => closeShort(underlying)}>
              Propose close
            </Button>
          )}
        </Card>
      ))}
    </div>
  );
}

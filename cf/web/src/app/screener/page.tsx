"use client";

import { useState } from "react";
import { Button, Card, Input, ScoreBar } from "@/components/ui";
import { ApiError, apiJson } from "@/lib/api";

interface PutRow {
  symbol?: string;
  strike: number;
  bid: number;
  ask: number;
  delta: number | null;
  putScore: number;
  rec: string;
  spreadScore?: number;
  liquidityScore?: number;
  premScore?: number;
  deltaScore?: number;
  ivScore?: number;
}

interface StockRow {
  symbol: string;
  name: string;
  price: number;
  wheelScore?: number;
  premiumScore?: number;
  liquidityScore?: number;
  stabilityScore?: number;
  fundamentalsScore?: number;
  chain?: { expiry: string; puts: PutRow[] };
}

export default function ScreenerPage() {
  const [mode, setMode] = useState<"puts" | "calls">("puts");
  const [symbols, setSymbols] = useState("F");
  const [preset, setPreset] = useState("moderate");
  const [callSymbol, setCallSymbol] = useState("AAPL");
  const [results, setResults] = useState<StockRow[]>([]);
  const [calls, setCalls] = useState<PutRow[]>([]);
  const [chain, setChain] = useState<StockRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function runPuts() {
    setError(null);
    setMessage(null);
    try {
      const submitted = await apiJson<{ run_id: string }>("/api/screen/puts", {
        method: "POST",
        body: JSON.stringify({
          symbols: symbols.split(/[,\s]+/).filter(Boolean),
          preset,
        }),
      });
      const run = await apiJson<{ results: { results: StockRow[] } }>(
        `/api/screen/runs/${submitted.run_id}`,
      );
      setResults(run.results?.results ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Screen failed");
    }
  }

  async function runCalls() {
    setError(null);
    try {
      const submitted = await apiJson<{ run_id: string }>("/api/screen/calls", {
        method: "POST",
        body: JSON.stringify({ symbol: callSymbol }),
      });
      const run = await apiJson<{ results: { calls: PutRow[] } }>(
        `/api/screen/runs/${submitted.run_id}`,
      );
      setCalls(run.results?.calls ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Call screen failed");
    }
  }

  async function propose(underlying: string, choice: "sell_put" | "sell_call") {
    setError(null);
    setMessage(null);
    try {
      const result = await apiJson<{ status: string; approval_id?: string; reasons?: string[] }>("/api/proposals", {
        method: "POST",
        body: JSON.stringify({ underlying, choice }),
      });
      if (result.status === "rejected") {
        setError(["Proposal refused", ...(result.reasons ?? [])].join(" · "));
        return;
      }
      setMessage(`Proposal ${result.status}`);
    } catch (err) {
      if (err instanceof ApiError) {
        setError([err.message, ...err.reasons].join(" · "));
      } else {
        setError("Proposal failed");
      }
    }
  }

  return (
    <div className="space-y-4" data-testid="screener">
      <h1 className="text-2xl font-semibold">Screener</h1>
      <p className="text-sm text-muted-foreground">
        Missing or rate-limited market data stops the screen. Retry after a minute if a free-tier limit is hit.
      </p>
      <Card data-testid="free-data-unavailable" className="space-y-2">
        <div className="text-sm font-medium">Free-plan filters</div>
        <ul className="space-y-1 text-sm text-muted-foreground">
          <li>P/E — not available on free data</li>
          <li>ROE — not available on free data</li>
          <li>margins — not available on free data</li>
          <li>dividend — not available on free data</li>
          <li>beta — not available on free data</li>
          <li>D/E — not available on free data</li>
          <li>sales growth — not available on free data</li>
        </ul>
        <p className="text-sm text-muted-foreground">
          Those filters are not applied. Missing earnings, quotes, or option chains still stop the screen. Names with earnings inside the safety window stay excluded.
        </p>
      </Card>
      <div className="flex gap-2">
        <Button variant={mode === "puts" ? "primary" : "secondary"} onClick={() => setMode("puts")}>Puts</Button>
        <Button variant={mode === "calls" ? "primary" : "secondary"} onClick={() => setMode("calls")}>Covered calls</Button>
      </div>
      {error && <p className="text-sm text-destructive" data-testid="screen-error">{error}</p>}
      {message && <p className="text-sm text-primary">{message}</p>}
      {mode === "puts" ? (
        <Card className="space-y-3">
          <Input data-testid="put-symbols" value={symbols} onChange={(e) => setSymbols(e.target.value)} />
          <select
            data-testid="put-preset"
            className="w-full rounded-lg border border-input bg-background px-3"
            value={preset}
            onChange={(e) => setPreset(e.target.value)}
          >
            <option value="conservative">conservative</option>
            <option value="moderate">moderate</option>
            <option value="aggressive">aggressive</option>
          </select>
          <Button data-testid="run-puts" onClick={runPuts}>Run put screen</Button>
        </Card>
      ) : (
        <Card className="space-y-3">
          <Input data-testid="call-symbol" value={callSymbol} onChange={(e) => setCallSymbol(e.target.value.toUpperCase())} />
          <Button data-testid="run-calls" onClick={runCalls}>Run call screen</Button>
        </Card>
      )}
      <div className="space-y-3">
        {results.map((row) => (
          <Card key={row.symbol} data-testid={`result-${row.symbol}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="font-semibold">{row.symbol}</div>
                <div className="text-sm text-muted-foreground">{row.name} · ${row.price.toFixed(2)}</div>
              </div>
              <div className="text-right">
                <div className="text-lg font-semibold">{row.wheelScore ?? "—"}</div>
                <div className="text-xs text-muted-foreground">wheel score</div>
              </div>
            </div>
            <div className="mt-3 space-y-2">
              <ScoreBar label="Premium" value={row.premiumScore ?? 0} />
              <ScoreBar label="Liquidity" value={row.liquidityScore ?? 0} />
              <ScoreBar label="Stability" value={row.stabilityScore ?? 0} />
              <ScoreBar label="Fundamentals" value={row.fundamentalsScore ?? 0} />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setChain(row)}>Option chain</Button>
              <Button data-testid={`propose-put-${row.symbol}`} onClick={() => propose(row.symbol, "sell_put")}>
                Propose put
              </Button>
            </div>
          </Card>
        ))}
        {calls.map((row) => (
          <Card key={row.symbol ?? row.strike}>
            <div className="font-medium">{row.symbol ?? callSymbol} {row.strike}</div>
            <div className="text-sm text-muted-foreground">score {row.putScore} · {row.rec}</div>
            <Button className="mt-3" onClick={() => propose(callSymbol, "sell_call")}>Propose call</Button>
          </Card>
        ))}
      </div>
      {chain && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/50 p-4 md:items-center md:justify-center" data-testid="chain-modal">
          <Card className="max-h-[80vh] w-full max-w-lg overflow-auto">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-semibold">{chain.symbol} chain {chain.chain?.expiry}</h2>
              <Button variant="ghost" onClick={() => setChain(null)}>Close</Button>
            </div>
            {(chain.chain?.puts ?? []).map((put) => (
              <div key={put.symbol ?? put.strike} className="border-t border-border py-3">
                <div className="flex justify-between text-sm">
                  <span>{put.symbol ?? put.strike}</span>
                  <span>{put.putScore} · {put.rec}</span>
                </div>
                <div className="mt-2 space-y-1">
                  <ScoreBar label="Spread" value={put.spreadScore ?? 0} />
                  <ScoreBar label="Delta" value={put.deltaScore ?? 0} />
                </div>
              </div>
            ))}
          </Card>
        </div>
      )}
    </div>
  );
}

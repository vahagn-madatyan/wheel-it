"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Card, Input } from "@/components/ui";
import { apiFetch, apiJson } from "@/lib/api";

interface KeyStatus {
  providers: Array<{ provider: string; key_name: string; masked?: string }>;
}

export default function SettingsPage() {
  const [budget, setBudget] = useState("10000");
  const [confirmed, setConfirmed] = useState(false);
  const [oauth, setOauth] = useState<string | null>(null);
  const [oauthEnabled, setOauthEnabled] = useState(false);
  const [alpacaKey, setAlpacaKey] = useState("");
  const [alpacaSecret, setAlpacaSecret] = useState("");
  const [finnhubKey, setFinnhubKey] = useState("");
  const [keys, setKeys] = useState<KeyStatus["providers"]>([]);
  const [limits, setLimits] = useState<Record<string, unknown> | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadKeys() {
    const status = await apiJson<KeyStatus>("/api/keys/status");
    setKeys(status.providers ?? []);
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("oauth")) setOauth(params.get("oauth"));
    apiJson<{ confirmed: boolean; budget?: number; suggested_budget?: number }>("/api/account/budget")
      .then((data) => {
        setConfirmed(Boolean(data.confirmed));
        setBudget(String(data.confirmed ? data.budget : data.suggested_budget ?? 10000));
      })
      .catch(() => undefined);
    apiJson<{ alpaca_oauth: boolean }>("/api/features")
      .then((data) => setOauthEnabled(Boolean(data.alpaca_oauth)))
      .catch(() => setOauthEnabled(false));
    loadKeys().catch(() => undefined);
    apiJson<Record<string, unknown>>("/api/risk-limits").then(setLimits).catch(() => undefined);
  }, []);

  const alpacaStored = keys.filter((row) => row.provider === "alpaca");
  const finnhubStored = keys.some((row) => row.provider === "finnhub");

  async function confirmBudget(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await apiJson("/api/account/budget", {
        method: "POST",
        body: JSON.stringify({ confirmed: true, budget: Number(budget) }),
      });
      setConfirmed(true);
      setMessage("Budget confirmed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Budget confirmation failed");
    }
  }

  async function saveAlpaca(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const keyRes = await apiFetch("/api/keys/alpaca", {
      method: "POST",
      body: JSON.stringify({ key_name: "api_key", key_value: alpacaKey, is_paper: true }),
    });
    const secretRes = await apiFetch("/api/keys/alpaca", {
      method: "POST",
      body: JSON.stringify({ key_name: "secret_key", key_value: alpacaSecret, is_paper: true }),
    });
    if (!keyRes.ok || !secretRes.ok) {
      setError("Paper key storage failed");
      return;
    }
    setAlpacaKey("");
    setAlpacaSecret("");
    setMessage("Paper Alpaca keys stored");
    await loadKeys();
  }

  async function verifyAlpaca() {
    setError(null);
    const response = await apiFetch("/api/keys/alpaca/verify", { method: "POST" });
    const body = (await response.json()) as { valid?: boolean; error?: string };
    if (!response.ok || !body.valid) {
      setError(body.error || "Paper key verify failed");
      return;
    }
    setMessage("Paper Alpaca keys verified");
  }

  async function deleteAlpaca() {
    setError(null);
    const response = await apiFetch("/api/keys/alpaca", { method: "DELETE" });
    if (!response.ok) {
      setError("Could not delete paper keys");
      return;
    }
    setMessage("Paper Alpaca keys deleted");
    await loadKeys();
  }

  async function saveFinnhub(event: React.FormEvent) {
    event.preventDefault();
    const response = await apiFetch("/api/keys/finnhub", {
      method: "POST",
      body: JSON.stringify({ key_name: "api_key", key_value: finnhubKey }),
    });
    if (!response.ok) {
      setError("Finnhub key storage failed");
      return;
    }
    setFinnhubKey("");
    setMessage("Finnhub key stored");
    await loadKeys();
  }

  return (
    <div className="space-y-4" data-testid="settings">
      <h1 className="text-2xl font-semibold">Settings</h1>
      {oauth && <p className="text-sm text-primary">Alpaca OAuth status: {oauth}</p>}
      {message && <p className="text-sm text-primary">{message}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Card>
        <h2 className="font-medium">Budget</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Screening and trading stay closed until you confirm a budget. $10,000 is only a suggestion.
        </p>
        <form className="mt-3 space-y-3" onSubmit={confirmBudget}>
          <Input
            data-testid="budget-input"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
          <Button data-testid="budget-confirm" type="submit">
            {confirmed ? "Update budget" : "Confirm budget"}
          </Button>
        </form>
      </Card>
      <Card data-testid="alpaca-paper-keys">
        <h2 className="font-medium">Alpaca paper connection</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Paper API keys are the beta connection path. Live keys are refused.
        </p>
        {alpacaStored.length > 0 && (
          <div className="mt-3 space-y-1 text-sm" data-testid="alpaca-masked-keys">
            {alpacaStored.map((row) => (
              <div key={row.key_name}>
                {row.key_name}: {row.masked || "••••••••"}
              </div>
            ))}
          </div>
        )}
        <form className="mt-4 space-y-3" onSubmit={saveAlpaca}>
          <Input
            data-testid="alpaca-key"
            placeholder="Paper API key"
            value={alpacaKey}
            onChange={(e) => setAlpacaKey(e.target.value)}
            autoComplete="off"
          />
          <Input
            data-testid="alpaca-secret"
            placeholder="Paper secret"
            type="password"
            value={alpacaSecret}
            onChange={(e) => setAlpacaSecret(e.target.value)}
            autoComplete="off"
          />
          <Button data-testid="alpaca-store" type="submit">Store paper keys</Button>
        </form>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button data-testid="alpaca-verify" type="button" variant="secondary" onClick={verifyAlpaca}>
            Verify paper keys
          </Button>
          <Button data-testid="alpaca-delete" type="button" variant="danger" onClick={deleteAlpaca}>
            Delete paper keys
          </Button>
        </div>
        {oauthEnabled && (
          <div className="mt-4 border-t border-border pt-4">
            <Link href="/connect/alpaca">
              <Button type="button" variant="secondary">Connect with Alpaca</Button>
            </Link>
          </div>
        )}
      </Card>
      <Card data-testid="finnhub-card" className="scroll-mb-[calc(7rem+env(safe-area-inset-bottom,0px))]">
        <h2 className="font-medium">Finnhub</h2>
        {finnhubStored && <p className="mt-2 text-sm">api_key: ••••••••</p>}
        <form className="mt-3 space-y-3" onSubmit={saveFinnhub}>
          <Input
            data-testid="finnhub-key"
            placeholder="Finnhub API key"
            type="password"
            value={finnhubKey}
            onChange={(e) => setFinnhubKey(e.target.value)}
          />
          <Button data-testid="finnhub-store" type="submit" variant="secondary">
            Store Finnhub key
          </Button>
        </form>
      </Card>
      <Card>
        <h2 className="font-medium">Risk limits (read-only)</h2>
        <pre className="mt-3 overflow-auto text-xs text-muted-foreground">
          {JSON.stringify(limits, null, 2)}
        </pre>
      </Card>
    </div>
  );
}

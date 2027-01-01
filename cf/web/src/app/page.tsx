"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui";
import { apiJson } from "@/lib/api";
import { money } from "@/lib/utils";

interface Account {
  buying_power: number;
  cash: number;
  portfolio_value: number;
  capital_at_risk: number;
  budget: number | null;
  budget_confirmed?: boolean;
}

interface Positions {
  wheel_state: Record<string, { type: string; positions?: Array<{ type: string; symbol: string; qty: number }> }>;
}

export default function DashboardPage() {
  const [account, setAccount] = useState<Account | null>(null);
  const [positions, setPositions] = useState<Positions | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      apiJson<Account>("/api/account"),
      apiJson<Positions>("/api/positions"),
    ])
      .then(([acct, pos]) => {
        setAccount(acct);
        setPositions(pos);
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  const kpis = [
    ["Buying power", money(account?.buying_power)],
    ["Cash", money(account?.cash)],
    ["Portfolio value", money(account?.portfolio_value)],
    ["Capital at risk", money(account?.capital_at_risk)],
    ["Budget", account?.budget_confirmed ? money(account.budget) : "Confirm in Settings"],
  ];
  const overBudget =
    Boolean(account?.budget_confirmed) &&
    account?.budget != null &&
    Number(account.capital_at_risk) > Number(account.budget);

  return (
    <div className="space-y-4" data-testid="dashboard">
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {overBudget && (
        <p
          data-testid="exposure-warning"
          className="rounded-lg border border-destructive bg-card p-3 text-sm text-destructive"
        >
          Capital at risk {money(account?.capital_at_risk)} is above the confirmed budget{" "}
          {money(account?.budget)}. New orders still use the shared exposure check.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {kpis.map(([label, value]) => (
          <Card key={label}>
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="mt-1 text-lg font-semibold">{value}</div>
          </Card>
        ))}
      </div>
      <Card>
        <h2 className="mb-3 text-sm font-medium">Wheel state</h2>
        <div className="space-y-2">
          {Object.entries(positions?.wheel_state ?? {}).map(([underlying, state]) => (
            <div key={underlying} className="rounded-lg border border-border p-3">
              <div className="font-medium">{underlying}</div>
              <div className="text-sm text-muted-foreground">{state.type.replace("_", " ")}</div>
              {(state.positions ?? []).map((leg) => (
                <div key={leg.symbol} className="text-xs text-muted-foreground">
                  {leg.symbol} · {leg.qty}
                </div>
              ))}
            </div>
          ))}
          {Object.keys(positions?.wheel_state ?? {}).length === 0 && (
            <p className="text-sm text-muted-foreground">No open wheel positions.</p>
          )}
        </div>
      </Card>
    </div>
  );
}

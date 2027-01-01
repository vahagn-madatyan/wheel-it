"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, Input } from "@/components/ui";
import { apiJson } from "@/lib/api";
import { formatWhen, money } from "@/lib/utils";

interface Order {
  clientOrderId: string;
  symbol: string;
  intentType: string;
  status: string;
  limitPrice?: number | null;
  sentLimitPrice?: number | null;
  filledQty?: number;
  createdAt: string;
  submittedAt?: string | null;
  filledAt?: string | null;
}

export default function LedgerPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiJson<{ orders: Order[] }>("/api/orders")
      .then((data) => setOrders(data.orders ?? []))
      .catch((err: Error) => setError(err.message));
  }, []);

  const filtered = useMemo(() => {
    return orders.filter((row) => {
      if (status !== "all" && row.status !== status) return false;
      if (query && !`${row.symbol} ${row.intentType}`.toLowerCase().includes(query.toLowerCase())) return false;
      return true;
    });
  }, [orders, status, query]);

  return (
    <div className="space-y-4" data-testid="ledger">
      <h1 className="text-2xl font-semibold">Ledger</h1>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="grid gap-2 md:grid-cols-2">
        <Input placeholder="Filter symbol or intent" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select
          className="rounded-lg border border-input bg-background px-3"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="all">All statuses</option>
          <option value="pending_approval">pending_approval</option>
          <option value="submitted">submitted</option>
          <option value="filled">filled</option>
          <option value="rejected">rejected</option>
          <option value="canceled">canceled</option>
        </select>
      </div>
      {filtered.map((row) => (
        <Card key={row.clientOrderId}>
          <div className="font-medium">{row.symbol}</div>
          <div className="text-sm text-muted-foreground">{row.intentType} · {row.status}</div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
            <div>Approved limit {money(row.limitPrice)}</div>
            <div>Sent limit {money(row.sentLimitPrice)}</div>
            <div>Filled qty {row.filledQty ?? 0}</div>
            <div>Created {formatWhen(row.createdAt)}</div>
            <div>Submitted {formatWhen(row.submittedAt)}</div>
            <div>Filled {formatWhen(row.filledAt)}</div>
          </div>
        </Card>
      ))}
    </div>
  );
}

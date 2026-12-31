'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api-client';
import {
  ScreenerResultsTable,
  type ColumnDef,
} from '@/components/screener-results-table';
import type {
  ProviderStatus,
  KeyStatusResponse,
} from '@/components/provider-card';

/* ── Column definitions for call screener results ── */

const CALL_COLUMNS: ColumnDef[] = [
  { key: 'symbol', label: 'Symbol', sortable: true },
  {
    key: 'strike',
    label: 'Strike',
    sortable: true,
    format: (v) => (v != null ? `$${Number(v).toFixed(2)}` : '—'),
  },
  { key: 'dte', label: 'DTE', sortable: true },
  {
    key: 'premium',
    label: 'Premium',
    sortable: true,
    format: (v) => (v != null ? `$${Number(v).toFixed(2)}` : '—'),
  },
  {
    key: 'delta',
    label: 'Delta',
    sortable: true,
    format: (v) => (v != null ? Number(v).toFixed(2) : '—'),
  },
  {
    key: 'oi',
    label: 'OI',
    sortable: true,
    format: (v) =>
      v != null
        ? Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 })
        : '—',
  },
  {
    key: 'spread',
    label: 'Spread',
    sortable: true,
    format: (v) => (v != null ? Number(v).toFixed(2) : '—'),
  },
  {
    key: 'annualized_return',
    label: 'Ann. Return',
    sortable: true,
    format: (v) => (v != null ? `${Number(v).toFixed(2)}%` : '—'),
  },
  {
    key: 'cost_basis',
    label: 'Cost Basis',
    sortable: true,
    format: (v) => (v != null ? `$${Number(v).toFixed(2)}` : '—'),
  },
];

/* ── Types for poll response ── */

interface CallResult {
  symbol: string;
  underlying: string;
  strike: number;
  dte: number;
  premium: number;
  delta: number | null;
  oi: number;
  spread: number;
  annualized_return: number;
  cost_basis: number;
}

interface RunStatusResponse {
  run_id: string;
  status: string;
  run_type: string;
  results: CallResult[] | null;
  error: string | null;
}

/* ── Page ── */

export default function CallScreenerPage() {
  /* Key connectivity */
  const [alpacaConnected, setAlpacaConnected] = useState<boolean | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  /* Form inputs */
  const [preset, setPreset] = useState('moderate');
  const [symbol, setSymbol] = useState('');
  const [costBasis, setCostBasis] = useState('');

  /* Screening state */
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<CallResult[] | null>(null);

  /* Polling ref */
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /* ── Key status check on mount ── */

  const fetchKeyStatus = useCallback(async () => {
    try {
      setStatusLoading(true);
      setStatusError(null);
      const res = await apiFetch('/api/keys/status');
      if (!res.ok) {
        throw new Error(`Failed to load key status (${res.status})`);
      }
      const data: KeyStatusResponse = await res.json();
      const alpaca = data.providers.find(
        (p: ProviderStatus) => p.provider === 'alpaca'
      );
      setAlpacaConnected(alpaca?.connected ?? false);
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : 'Failed to check key status'
      );
      setAlpacaConnected(false);
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchKeyStatus();
  }, [fetchKeyStatus]);

  /* ── Cleanup polling on unmount ── */

  useEffect(() => {
    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, []);

  /* ── Polling logic ── */

  function startPolling(runId: string) {
    intervalRef.current = setInterval(async () => {
      try {
        const res = await apiFetch(`/api/screen/runs/${runId}`);
        if (!res.ok) {
          throw new Error(`Poll failed (${res.status})`);
        }
        const data: RunStatusResponse = await res.json();

        if (data.status === 'completed') {
          if (intervalRef.current) clearInterval(intervalRef.current);
          intervalRef.current = null;
          setResults(data.results ?? []);
          setLoading(false);
        } else if (data.status === 'failed') {
          if (intervalRef.current) clearInterval(intervalRef.current);
          intervalRef.current = null;
          setError(data.error ?? 'Screening failed');
          setLoading(false);
        }
        // "pending" or "running" → continue polling
      } catch (err) {
        if (intervalRef.current) clearInterval(intervalRef.current);
        intervalRef.current = null;
        setError(err instanceof Error ? err.message : 'Polling error');
        setLoading(false);
      }
    }, 2000);
  }

  /* ── Submit handler ── */

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setResults(null);

    const trimmedSymbol = symbol.trim().toUpperCase();
    if (!trimmedSymbol) {
      setError('Enter a symbol');
      return;
    }

    const cb = parseFloat(costBasis);
    if (!cb || cb <= 0) {
      setError('Cost basis must be greater than 0');
      return;
    }

    setLoading(true);

    try {
      const res = await apiFetch('/api/screen/calls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: trimmedSymbol,
          cost_basis: cb,
          preset,
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(
          body?.detail ?? `Screening request failed (${res.status})`
        );
      }

      const data: { run_id: string; status: string } = await res.json();
      startPolling(data.run_id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to start screening'
      );
      setLoading(false);
    }
  }

  /* ── Render: Loading key status ── */

  if (statusLoading) {
    return (
      <div className="max-w-4xl">
        <h1 className="text-2xl font-bold text-gray-900">Call Screener</h1>
        <p className="mt-4 text-gray-500">Checking API key status…</p>
      </div>
    );
  }

  /* ── Render: Key status error ── */

  if (statusError) {
    return (
      <div className="max-w-4xl">
        <h1 className="text-2xl font-bold text-gray-900">Call Screener</h1>
        <div
          className="mt-4 p-4 rounded-md bg-red-50 border border-red-200 text-red-700 text-sm"
          role="alert"
        >
          {statusError}
        </div>
      </div>
    );
  }

  /* ── Render: Alpaca not connected ── */

  if (!alpacaConnected) {
    return (
      <div className="max-w-4xl">
        <h1 className="text-2xl font-bold text-gray-900">Call Screener</h1>
        <div className="mt-6 bg-white rounded-lg shadow-sm border border-gray-200 p-6 text-center">
          <p className="text-gray-600">
            Connect your Alpaca API keys to use the screener.
          </p>
          <Link
            href="/settings"
            className="mt-4 inline-block px-4 py-2 bg-blue-600 text-white text-sm rounded-md font-medium hover:bg-blue-700 transition-colors"
          >
            Go to Settings
          </Link>
        </div>
      </div>
    );
  }

  /* ── Render: Main screener UI ── */

  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl font-bold text-gray-900">Call Screener</h1>
      <p className="mt-2 text-gray-600">
        Screen for covered calls on a position you hold.
      </p>

      {/* Form */}
      <form
        onSubmit={handleSubmit}
        className="mt-6 bg-white rounded-lg shadow-sm border border-gray-200 p-6 space-y-4"
      >
        {/* Preset */}
        <div>
          <label
            htmlFor="preset"
            className="block text-sm font-medium text-gray-700 mb-1"
          >
            Preset
          </label>
          <select
            id="preset"
            value={preset}
            onChange={(e) => setPreset(e.target.value)}
            disabled={loading}
            className="w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-gray-900 bg-white"
          >
            <option value="conservative">Conservative</option>
            <option value="moderate">Moderate</option>
            <option value="aggressive">Aggressive</option>
          </select>
        </div>

        {/* Symbol */}
        <div>
          <label
            htmlFor="symbol"
            className="block text-sm font-medium text-gray-700 mb-1"
          >
            Symbol
          </label>
          <input
            id="symbol"
            type="text"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            placeholder="AAPL"
            required
            disabled={loading}
            className="w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-gray-900"
          />
          <p className="mt-1 text-xs text-gray-500">
            Ticker symbol of the stock you hold
          </p>
        </div>

        {/* Cost Basis */}
        <div>
          <label
            htmlFor="cost-basis"
            className="block text-sm font-medium text-gray-700 mb-1"
          >
            Cost Basis
          </label>
          <input
            id="cost-basis"
            type="number"
            step="0.01"
            min="0.01"
            value={costBasis}
            onChange={(e) => setCostBasis(e.target.value)}
            placeholder="175.00"
            required
            disabled={loading}
            className="w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-gray-900"
          />
          <p className="mt-1 text-xs text-gray-500">
            Average entry price per share
          </p>
        </div>

        {/* Submit */}
        <button
          type="submit"
          disabled={loading}
          className="w-full py-2 px-4 bg-blue-600 text-white rounded-md font-medium hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {loading ? 'Screening…' : 'Run Screener'}
        </button>
      </form>

      {/* Error */}
      {error && (
        <div
          className="mt-4 p-4 rounded-md bg-red-50 border border-red-200 text-red-700 text-sm"
          role="alert"
        >
          {error}
        </div>
      )}

      {/* Progress indicator */}
      {loading && (
        <div className="mt-8 flex flex-col items-center justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-blue-600 border-t-transparent" />
          <p className="mt-4 text-gray-600">Screening in progress…</p>
        </div>
      )}

      {/* Results */}
      {results && !loading && (
        <div className="mt-6 bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-200">
            <h2 className="text-lg font-semibold text-gray-900">
              Results ({results.length})
            </h2>
          </div>
          <ScreenerResultsTable
            columns={CALL_COLUMNS}
            data={results as unknown as Record<string, unknown>[]}
          />
          <div className="px-6 py-4 border-t border-gray-200 space-y-2">
            {results.map((row) => (
              <button
                key={row.symbol}
                data-testid={`sell-call-${row.underlying}`}
                className="mr-2 px-3 py-1.5 bg-blue-600 text-white text-sm rounded-md"
                onClick={async () => {
                  setError(null);
                  const res = await apiFetch('/api/orders', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      symbol: row.symbol,
                      underlying: row.underlying,
                      intent_type: 'sell_call',
                      qty: 1,
                      strike: row.strike,
                      delta: row.delta,
                      paper: true,
                    }),
                  });
                  const body = await res.json().catch(() => null);
                  if (!res.ok) {
                    setError(body?.detail ?? `Order request failed (${res.status})`);
                    return;
                  }
                  alert(`Queued for approval: ${body.status}`);
                }}
              >
                Sell call {row.underlying}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

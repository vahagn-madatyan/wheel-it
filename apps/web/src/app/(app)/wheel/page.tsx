'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

interface OrderRow {
  client_order_id: string;
  symbol: string;
  intent_type: string;
  status: string;
}

interface Position {
  symbol: string;
  qty: string;
  asset_class: string;
}

export default function WheelPage() {
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [positions, setPositions] = useState<Position[]>([]);
  const [killTripped, setKillTripped] = useState(false);
  const [fakeAssignment, setFakeAssignment] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [ordersRes, positionsRes, killRes, capRes] = await Promise.all([
      apiFetch('/api/orders'),
      apiFetch('/api/positions'),
      apiFetch('/api/kill-switch'),
      apiFetch('/api/trading/capabilities'),
    ]);
    if (ordersRes.ok) {
      const data = await ordersRes.json();
      setOrders(data.orders ?? []);
    }
    if (positionsRes.ok) {
      const data = await positionsRes.json();
      setPositions(data.positions ?? []);
    }
    if (killRes.ok) {
      const data = await killRes.json();
      setKillTripped(Boolean(data.tripped));
    }
    if (capRes.ok) {
      const data = await capRes.json();
      setFakeAssignment(Boolean(data.fake_assignment));
    }
  }, []);

  useEffect(() => {
    load().catch((err) => setError(err instanceof Error ? err.message : 'Failed to load wheel'));
  }, [load]);

  async function post(path: string, body?: unknown) {
    setError(null);
    setMessage(null);
    const res = await apiFetch(path, {
      method: 'POST',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.detail ?? `Request failed (${res.status})`);
    }
    return data;
  }

  async function liquidate(symbol: string) {
    try {
      const data = await post('/api/orders', {
        symbol,
        underlying: symbol.length > 10 ? symbol.slice(0, -15) : symbol,
        intent_type: 'liquidate',
        qty: 1,
        paper: true,
      });
      setMessage(`Liquidation queued: ${data.status}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Liquidation failed');
    }
  }

  async function assign(underlying: string) {
    try {
      await post('/api/wheel/simulate-assignment', { underlying });
      setMessage(`Assigned ${underlying}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assignment failed');
    }
  }

  async function toggleKill() {
    try {
      const data = await post('/api/kill-switch', {
        tripped: !killTripped,
        reason: 'manual kill switch',
      });
      setKillTripped(Boolean(data.tripped));
      setMessage(data.tripped ? 'Kill switch tripped' : 'Kill switch cleared');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kill switch failed');
    }
  }

  async function tryLiveOrder() {
    try {
      await post('/api/orders', {
        symbol: 'WHEEL',
        underlying: 'WHEEL',
        intent_type: 'sell_put',
        qty: 1,
        strike: 45,
        delta: -0.2,
        paper: false,
        live_opt_in: false,
      });
      setError('Live order was accepted without opt-in');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Live order refused');
    }
  }

  const underlyings = Array.from(
    new Set(
      positions.map((p) => (p.symbol.length > 10 ? p.symbol.replace(/\d{6}[PC]\d{8}$/, '') : p.symbol)),
    ),
  );

  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl font-bold text-gray-900">Wheel</h1>
      <p className="mt-2 text-gray-600">
        Approve queued paper orders, handle assignment, liquidate, or trip the kill switch.
      </p>
      {error && (
        <div className="mt-4 p-3 rounded-md bg-red-50 border border-red-200 text-red-700 text-sm" role="alert">
          {error}
        </div>
      )}
      {message && (
        <div className="mt-4 p-3 rounded-md bg-green-50 border border-green-200 text-green-800 text-sm" data-testid="wheel-message">
          {message}
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-3">
        <button
          data-testid="kill-switch"
          onClick={toggleKill}
          className="px-4 py-2 bg-red-600 text-white text-sm rounded-md"
        >
          {killTripped ? 'Clear kill switch' : 'Trip kill switch'}
        </button>
        <button
          data-testid="try-live-order"
          onClick={tryLiveOrder}
          className="px-4 py-2 bg-gray-800 text-white text-sm rounded-md"
        >
          Try live order
        </button>
      </div>
      <p className="mt-2 text-sm text-gray-600" data-testid="kill-status">
        Kill switch: {killTripped ? 'tripped' : 'clear'}
      </p>

      <div className="mt-6 bg-white rounded-lg shadow-sm border border-gray-200 p-6">
        <h2 className="text-lg font-semibold text-gray-900">Positions</h2>
        {positions.length === 0 ? (
          <p className="mt-3 text-gray-500">No open positions</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {positions.map((pos) => (
              <li key={pos.symbol} className="flex items-center justify-between">
                <span data-testid={`position-${pos.symbol}`}>
                  {pos.symbol} · {pos.qty} · {pos.asset_class}
                </span>
                <button
                  data-testid={`liquidate-${pos.symbol}`}
                  onClick={() => liquidate(pos.symbol)}
                  className="px-3 py-1 text-sm bg-gray-200 rounded-md"
                >
                  Liquidate
                </button>
              </li>
            ))}
          </ul>
        )}
        {fakeAssignment && underlyings.length > 0 && (
          <div className="mt-4 flex gap-2">
            {underlyings.map((underlying) => (
              <button
                key={underlying}
                data-testid={`assign-${underlying}`}
                onClick={() => assign(underlying)}
                className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-md"
              >
                Simulate assignment {underlying}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="mt-6 bg-white rounded-lg shadow-sm border border-gray-200 p-6">
        <h2 className="text-lg font-semibold text-gray-900">Orders</h2>
        {orders.length === 0 ? (
          <p className="mt-3 text-gray-500">No orders</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {orders.map((order) => (
              <li key={order.client_order_id} data-testid={`order-${order.client_order_id}`}>
                {order.intent_type} {order.symbol} · {order.status}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

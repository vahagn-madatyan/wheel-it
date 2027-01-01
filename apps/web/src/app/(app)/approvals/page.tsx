'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

interface Approval {
  approval_id: string;
  client_order_id: string;
  status: string;
  symbol: string | null;
  intent_type: string | null;
  expires_at: string;
}

export default function ApprovalsPage() {
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch('/api/approvals');
    if (!res.ok) {
      throw new Error(`Failed to load approvals (${res.status})`);
    }
    const data = await res.json();
    setApprovals(data.approvals ?? []);
  }, []);

  useEffect(() => {
    load().catch((err) => setError(err instanceof Error ? err.message : 'Failed to load'));
  }, [load]);

  async function decide(id: string, action: 'approve' | 'reject') {
    setBusy(id);
    setError(null);
    try {
      const res = await apiFetch(`/api/approvals/${id}/${action}`, { method: 'POST' });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail ?? `Failed to ${action}`);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl font-bold text-gray-900">Approvals</h1>
      <p className="mt-2 text-gray-600">
        Paper orders stay queued until you approve them. Nothing is sent to the broker before approval.
      </p>
      {error && (
        <div className="mt-4 p-3 rounded-md bg-red-50 border border-red-200 text-red-700 text-sm" role="alert">
          {error}
        </div>
      )}
      <div className="mt-6 bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
        {approvals.length === 0 ? (
          <div className="text-center py-12 text-gray-500">No approvals</div>
        ) : (
          <ul className="divide-y divide-gray-200">
            {approvals.map((item) => (
              <li key={item.approval_id} className="px-6 py-4 flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium text-gray-900">
                    {item.intent_type ?? 'order'} {item.symbol ?? item.client_order_id}
                  </p>
                  <p className="text-sm text-gray-500">
                    {item.status} · expires {item.expires_at}
                  </p>
                </div>
                {item.status === 'pending' && (
                  <div className="flex gap-2">
                    <button
                      data-testid={`approve-${item.approval_id}`}
                      disabled={busy === item.approval_id}
                      onClick={() => decide(item.approval_id, 'approve')}
                      className="px-3 py-1.5 bg-blue-600 text-white text-sm rounded-md"
                    >
                      Approve
                    </button>
                    <button
                      disabled={busy === item.approval_id}
                      onClick={() => decide(item.approval_id, 'reject')}
                      className="px-3 py-1.5 bg-gray-200 text-gray-800 text-sm rounded-md"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export interface IntentPayload {
  user_id: string;
  account_id: string;
  symbol: string;
  underlying: string;
  side: string;
  qty: number;
  intent_type: string;
  strike?: number | null;
  expiry?: string;
  quote_timestamp?: string;
  cycle?: number;
}

export function canonicalIntentPayload(
  payload: IntentPayload,
): Record<string, string | number | null> {
  const strike = payload.strike;
  return {
    user_id: payload.user_id,
    account_id: payload.account_id,
    symbol: payload.symbol,
    underlying: payload.underlying,
    side: payload.side,
    qty: Number(payload.qty),
    intent_type: payload.intent_type,
    strike: strike == null ? null : Math.round(Number(strike) * 10_000) / 10_000,
    expiry: payload.expiry || "",
    cycle: payload.cycle ?? 0,
  };
}

export async function intentIdempotencyKeyFromPayload(
  payload: IntentPayload,
): Promise<string> {
  const canonical = canonicalIntentPayload(payload);
  const keys = Object.keys(canonical).sort();
  const ordered: Record<string, string | number | null> = {};
  for (const key of keys) {
    ordered[key] = canonical[key] ?? null;
  }
  const raw = JSON.stringify(ordered);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(raw),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

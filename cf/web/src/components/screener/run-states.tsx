"use client";

import { FailureAlert } from "@/components/ui/feedback";
import { ApiError, errorMessages } from "@/lib/api";

/** Extra help the server's reason does not give. */
function hintFor(messages: string[], tickers: string[]): string | null {
  const text = messages.join(" ");
  if (tickers.length < 2) return null;
  if (/Massive free plan rate limit/i.test(text)) {
    return "Stocks that were already checked are kept for 12 hours, so a retry picks up where this stopped.";
  }
  if (/(missing|failed|expiry) for [A-Z]/.test(text)) {
    return "One stock with missing data stops the whole screen. Remove it, or try again later.";
  }
  return null;
}

/** A run that produced nothing. Earlier results are gone, so nothing stale can be proposed. */
export function BlockedScreen({
  error,
  tickers,
  onRetry,
}: {
  error: unknown;
  tickers: string[];
  onRetry: () => void;
}) {
  const refused = error instanceof ApiError && error.status < 500;
  const hint = hintFor(errorMessages(error), tickers);
  return (
    <FailureAlert
      tone="warning"
      data-testid="screen-error"
      title={refused ? "This screen was blocked" : "This screen did not finish"}
      error={error}
      retry={onRetry}
    >
      {hint && <p className="mt-1">{hint}</p>}
    </FailureAlert>
  );
}

"use client";

import { useNow } from "@/lib/hooks";
import { useResource } from "@/lib/resource";
import type { ApprovalsResponse, KillSwitchResponse } from "@/lib/types";

export const SHELL_POLL = ["/api/approvals", "/api/kill-switch"] as const;

/** Approvals still waiting for a decision. Undefined while unknown. */
export function usePendingCount(): number | undefined {
  const { data, error } = useResource<ApprovalsResponse>("/api/approvals");
  const now = useNow(1000);
  if (!data || error) return undefined;
  return data.approvals.filter(
    (row) => row.status === "pending" && Date.parse(row.expires_at) > now,
  ).length;
}

/** Trading state everywhere in the app. An error is "unknown", never "enabled". */
export function useTradingState(): {
  state: "loading" | "enabled" | "stopped" | "unknown";
  reason: string | null;
  scope: "account" | "global" | null;
  /** The last answer was "stopped", even if the status could not be read since. */
  lastKnownStopped: boolean;
} {
  const { data, error, loading } = useResource<KillSwitchResponse>("/api/kill-switch");
  const lastKnownStopped = data?.tripped === true;
  const none = { reason: null, scope: null, lastKnownStopped };
  if (loading) return { state: "loading", ...none };
  if (error || !data || typeof data.tripped !== "boolean") {
    return { state: "unknown", ...none };
  }
  if (!data.tripped) return { state: "enabled", ...none };
  const account = data.accounts?.find((row) => row.kill_switch);
  return {
    state: "stopped",
    reason: account?.reason ?? data.global?.reason ?? null,
    scope: account ? "account" : "global",
    lastKnownStopped,
  };
}

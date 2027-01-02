"use client";

import { useResource } from "@/lib/resource";
import type { ApprovalsResponse, KillSwitchResponse } from "@/lib/types";

export const SHELL_POLL = ["/api/approvals", "/api/kill-switch"] as const;

/** Approvals still waiting for a decision. Undefined while unknown. */
export function usePendingCount(): number | undefined {
  const { data, error } = useResource<ApprovalsResponse>("/api/approvals");
  if (!data || error) return undefined;
  return data.approvals.filter(
    (row) => row.status === "pending" && Date.parse(row.expires_at) > Date.now(),
  ).length;
}

/** Trading state everywhere in the app. An error is "unknown", never "enabled". */
export function useTradingState(): {
  state: "loading" | "enabled" | "stopped" | "unknown";
  reason: string | null;
  scope: "account" | "global" | null;
} {
  const { data, error, loading } = useResource<KillSwitchResponse>("/api/kill-switch");
  if (loading) return { state: "loading", reason: null, scope: null };
  if (error || !data || typeof data.tripped !== "boolean") {
    return { state: "unknown", reason: null, scope: null };
  }
  if (!data.tripped) return { state: "enabled", reason: null, scope: null };
  const account = data.accounts?.find((row) => row.kill_switch);
  return {
    state: "stopped",
    reason: account?.reason ?? data.global?.reason ?? null,
    scope: account ? "account" : "global",
  };
}

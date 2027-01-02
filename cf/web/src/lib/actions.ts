/**
 * Every trading mutation the browser can make. Bodies carry a choice, an id or a reason:
 * the server picks the contract, side, price, quantity and risk inputs.
 * Nothing here retries.
 */
import { apiJson } from "@/lib/api";
import { refresh, remember } from "@/lib/resource";
import type {
  CallScreenResults,
  KillSwitchResponse,
  KillSwitchResult,
  ProposalChoice,
  ProposalResult,
  PutScreenResults,
} from "@/lib/types";

function post<T>(path: string, body?: unknown): Promise<T> {
  return apiJson<T>(path, {
    method: "POST",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function runResults<T>(path: string, body: unknown): Promise<T | null> {
  const { run_id: id } = await post<{ run_id: string }>(path, body);
  const run = await apiJson<{ results: T | null }>(`/api/screen/runs/${id}`);
  return run.results ?? null;
}

export function screenPuts(symbols: string[], preset: string): Promise<PutScreenResults | null> {
  return runResults("/api/screen/puts", { symbols, preset });
}

export function screenCalls(symbol: string): Promise<CallScreenResults | null> {
  return runResults("/api/screen/calls", { symbol });
}

export async function propose(
  underlying: string,
  choice: ProposalChoice,
): Promise<ProposalResult> {
  try {
    return await post<ProposalResult>("/api/proposals", { underlying, choice });
  } finally {
    void refresh("/api/approvals");
    void refresh("/api/orders");
    // A daily-loss breach can trip the switch while the server evaluates a proposal.
    void refresh("/api/kill-switch");
  }
}

export async function decideApproval(
  id: string,
  decision: "approve" | "reject",
): Promise<ProposalResult> {
  try {
    return await post<ProposalResult>(`/api/approvals/${id}/${decision}`);
  } finally {
    await Promise.all([refresh("/api/approvals"), refresh("/api/orders")]);
    void refresh("/api/positions");
    void refresh("/api/account");
    void refresh("/api/kill-switch");
  }
}

export async function setKillSwitch(tripped: boolean, reason: string): Promise<KillSwitchResult> {
  const text = reason.trim();
  if (!text) throw new Error("A reason is required.");
  try {
    const result = await post<KillSwitchResult>("/api/kill-switch", { tripped, reason: text });
    remember<KillSwitchResponse>("/api/kill-switch", (current) => {
      const global = current?.global ?? { tripped: false, reason: null };
      const account_id = result.account_id ?? current?.accounts[0]?.account_id ?? "";
      const others = current?.accounts.filter((row) => row.account_id !== account_id) ?? [];
      const own = {
        account_id,
        kill_switch: result.tripped,
        reason: result.tripped ? text : null,
      };
      const accounts = [own, ...others];
      return {
        tripped: global.tripped || accounts.some((row) => row.kill_switch),
        global,
        accounts,
      };
    });
    return result;
  } finally {
    await refresh("/api/kill-switch");
    void refresh("/api/approvals");
    void refresh("/api/orders");
  }
}

/** Called only from the budget form's submit button. The server refuses anything but `confirmed: true`. */
export async function confirmBudget(budget: number): Promise<void> {
  try {
    await post("/api/account/budget", { confirmed: true, budget });
  } finally {
    void refresh("/api/account/budget");
    void refresh("/api/account");
  }
}

export type KeyProvider = "alpaca" | "finnhub";

/** Stores one secret. The value is sent once and never kept, logged or put in a URL. */
export async function storeKey(
  provider: KeyProvider,
  keyName: "api_key" | "secret_key",
  value: string,
): Promise<void> {
  await post(`/api/keys/${provider}`, {
    key_name: keyName,
    key_value: value,
    ...(provider === "alpaca" ? { is_paper: true } : {}),
  });
}

/** Resolves to null when the keys work, or to the server's reason when they do not. */
export async function verifyAlpacaKeys(): Promise<string | null> {
  const result = await post<{ valid?: boolean; error?: string | null }>("/api/keys/alpaca/verify");
  return result.valid ? null : result.error || "invalid credentials";
}

export async function deleteKeys(provider: KeyProvider): Promise<void> {
  await apiJson(`/api/keys/${provider}`, { method: "DELETE" });
}

/** Re-reads everything that depends on which keys are saved. */
export async function refreshAfterKeyChange(): Promise<void> {
  void refresh("/api/account");
  void refresh("/api/positions");
  await refresh("/api/keys/status");
}

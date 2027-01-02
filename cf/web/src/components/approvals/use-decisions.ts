"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { Action, Decision } from "@/components/approvals/model";
import { decideApproval } from "@/lib/actions";
import type { Approval } from "@/lib/types";

interface State {
  byId: Record<string, Decision>;
  latestId: string | null;
}

/**
 * Kept outside the page, so leaving Approvals while the server works neither loses the answer nor
 * offers the same buttons again. Switching users reloads the page, which clears it.
 */
const EMPTY: State = { byId: {}, latestId: null };
let state = EMPTY;
let viewers = 0;
const listeners = new Set<() => void>();

function write(next: State) {
  state = next;
  listeners.forEach((notify) => notify());
}

function isSubmitting(): boolean {
  return Object.values(state.byId).some((decision) => decision.state === "submitting");
}

/** Sends one decision at a time and remembers what came back. Nothing is retried. */
async function decide(approval: Approval, action: Action): Promise<void> {
  // The store changes at once, so a fast second press cannot get past this.
  if (isSubmitting()) return;
  const id = approval.approval_id;
  const save = (decision: Decision) =>
    write({ byId: { ...state.byId, [id]: decision }, latestId: id });
  save({ action, approval, state: "submitting" });
  try {
    const { status } = await decideApproval(id, action);
    save({ action, approval, state: "done", status });
  } catch (error) {
    save({ action, approval, state: "failed", error });
  }
}

/** Results were read on this visit. Only an answer that is still on its way is kept. */
function forgetFinished() {
  const open = Object.entries(state.byId).filter(([, row]) => row.state === "submitting");
  write({ byId: Object.fromEntries(open), latestId: open[0]?.[0] ?? null });
}

export interface Decisions {
  byId: Record<string, Decision>;
  /** The most recent decision. */
  latest: Decision | null;
  submitting: boolean;
  decide: (approval: Approval, action: Action) => Promise<void>;
}

export function useDecisions(): Decisions {
  const { byId, latestId } = useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => state,
    () => EMPTY,
  );
  useEffect(() => {
    viewers += 1;
    return () => {
      viewers -= 1;
      // React can remount at once in development, and that is not leaving the page.
      queueMicrotask(() => viewers === 0 && forgetFinished());
    };
  }, []);
  return {
    byId,
    latest: latestId ? (byId[latestId] ?? null) : null,
    submitting: isSubmitting(),
    decide,
  };
}

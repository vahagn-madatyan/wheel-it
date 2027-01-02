"use client";

import { useCallback, useRef, useState } from "react";
import type { Action, Decision } from "@/components/approvals/model";
import { decideApproval } from "@/lib/actions";
import type { Approval } from "@/lib/types";

export interface Decisions {
  byId: Record<string, Decision>;
  /** The most recent decision. */
  latest: Decision | null;
  submitting: boolean;
  decide: (approval: Approval, action: Action) => Promise<void>;
}

/** Sends one decision at a time and remembers what came back. Nothing is retried. */
export function useDecisions(): Decisions {
  const [byId, setById] = useState<Record<string, Decision>>({});
  const [latestId, setLatestId] = useState<string | null>(null);
  // State is a render behind a fast second press, so the lock is a ref.
  const locked = useRef(false);

  const decide = useCallback(async (approval: Approval, action: Action) => {
    if (locked.current) return;
    locked.current = true;
    const id = approval.approval_id;
    const save = (decision: Decision) => setById((all) => ({ ...all, [id]: decision }));
    setLatestId(id);
    save({ action, approval, state: "submitting" });
    try {
      const { status } = await decideApproval(id, action);
      save({ action, approval, state: "done", status });
    } catch (error) {
      save({ action, approval, state: "failed", error });
    } finally {
      locked.current = false;
    }
  }, []);

  const latest = latestId ? (byId[latestId] ?? null) : null;
  return { byId, latest, submitting: latest?.state === "submitting", decide };
}

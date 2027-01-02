"use client";

import { useState } from "react";
import type { CallScreenResults, PutScreenResults } from "@/lib/types";

export const PRESETS = ["conservative", "moderate", "aggressive"] as const;
export type Preset = (typeof PRESETS)[number];

export interface PutQuery {
  tickers: string[];
  preset: Preset;
}

/** One screen from press to answer. Starting a run drops the last one, so nothing stale can be proposed. */
export type Run<Query, Data> =
  | { status: "idle" }
  | { status: "running"; query: Query }
  | { status: "failed"; query: Query; error: unknown }
  | { status: "done"; query: Query; data: Data; finishedAt: string };

export type PutRun = Run<PutQuery, PutScreenResults>;
export type CallRun = Run<string, CallScreenResults>;

export function useRun<Query, Data>() {
  const [run, setRun] = useState<Run<Query, Data>>({ status: "idle" });
  async function start(query: Query, request: () => Promise<Data | null>) {
    setRun({ status: "running", query });
    try {
      const data = await request();
      if (!data) throw new Error("The server returned no results.");
      setRun({ status: "done", query, data, finishedAt: new Date().toISOString() });
    } catch (error) {
      setRun({ status: "failed", query, error });
    }
  }
  return [run, start] as const;
}

/** `f, ko  F` becomes `["F", "KO"]`. */
export function parseTickers(text: string): string[] {
  return [...new Set(text.toUpperCase().split(/[,\s]+/).filter(Boolean))];
}

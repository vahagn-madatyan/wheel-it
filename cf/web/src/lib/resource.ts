"use client";

/**
 * A small shared cache for GET endpoints. Panels that read the same path share one request,
 * keep their last data while it refreshes, and fail on their own.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { apiJson } from "@/lib/api";

interface Entry {
  data: unknown;
  error: unknown;
  fetching: boolean;
  settled: boolean;
  version: number;
  inflight: Promise<void> | null;
}

const IDLE: Entry = {
  data: undefined,
  error: null,
  fetching: false,
  settled: false,
  version: 0,
  inflight: null,
};

const cache = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();

function read(path: string): Entry {
  return cache.get(path) ?? IDLE;
}

function write(path: string, patch: Partial<Entry>): void {
  cache.set(path, { ...read(path), ...patch });
  listeners.get(path)?.forEach((notify) => notify());
}

/** Saves what a write's own answer already proved, in case the next read fails. */
export function remember<T>(path: string, next: (current: T | undefined) => T): void {
  write(path, { data: next(read(path).data as T | undefined) });
}

/** Starts a new request. Later calls win, so a slow earlier response cannot overwrite them. */
export function refresh(path: string): Promise<void> {
  const version = read(path).version + 1;
  const inflight = apiJson<unknown>(path).then(
    (data) => {
      if (read(path).version !== version) return;
      write(path, { data, error: null, fetching: false, settled: true, inflight: null });
    },
    (error: unknown) => {
      if (read(path).version !== version) return;
      write(path, { error, fetching: false, settled: true, inflight: null });
    },
  );
  write(path, { version, fetching: true, inflight });
  return inflight;
}

function revalidate(path: string): void {
  if (!read(path).inflight) void refresh(path);
}

export interface Resource<T> {
  /** Last successful response. Still set when a later refresh fails; check `error` first. */
  data: T | undefined;
  error: unknown;
  /** True until the first response, good or bad. */
  loading: boolean;
  fetching: boolean;
  reload: () => Promise<void>;
}

export function useResource<T>(path: string): Resource<T> {
  const subscribe = useCallback(
    (notify: () => void) => {
      const set = listeners.get(path) ?? new Set();
      set.add(notify);
      listeners.set(path, set);
      return () => set.delete(notify);
    },
    [path],
  );
  const entry = useSyncExternalStore(
    subscribe,
    () => read(path),
    () => IDLE,
  );
  useEffect(() => revalidate(path), [path]);
  const reload = useCallback(() => refresh(path), [path]);
  return {
    data: entry.data as T | undefined,
    error: entry.error,
    loading: !entry.settled,
    fetching: entry.fetching,
    reload,
  };
}

/** Re-reads paths on an interval and when the tab regains focus. Reads only. */
export function usePolling(paths: readonly string[], intervalMs: number): void {
  const key = paths.join("|");
  useEffect(() => {
    const run = () => {
      if (document.visibilityState === "visible") key.split("|").forEach(revalidate);
    };
    const timer = window.setInterval(run, intervalMs);
    document.addEventListener("visibilitychange", run);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [key, intervalMs]);
}

"use client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

const TIMEOUT_MS = 30_000;

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields?: Record<string, string>,
    public details?: { blockers?: string[] } & Record<string, unknown>,
    public requestId?: string,
  ) { super(message); this.name = "ApiError"; }
}

// Counts requests in flight so the page can show a progress bar (reads) and a "Working…" pill (saves).
const pending = { reads: 0, writes: 0 };
let snapshot = "0:0";
const listeners = new Set<() => void>();
function track(write: boolean, delta: 1 | -1) {
  pending[write ? "writes" : "reads"] += delta;
  snapshot = `${pending.reads}:${pending.writes}`;
  listeners.forEach((l) => l());
}
/** { reads, writes } currently in flight. */
export function usePending() {
  const snap = useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => snapshot, () => "0:0");
  const [reads, writes] = snap.split(":").map(Number);
  return { reads, writes };
}

let refreshing: Promise<boolean> | null = null;
const refresh = () =>
  fetch("/api/auth/refresh", { method: "POST", credentials: "include" }).then((r) => r.ok).catch(() => false);

async function send(path: string, opts: { method?: string; body?: unknown }): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    return await fetch(`/api${path}`, {
      method: opts.method ?? "GET",
      credentials: "include",
      signal: ctl.signal,
      headers: opts.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new ApiError(0, "The server took too long to answer. Check your connection and try again.");
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  } finally {
    clearTimeout(timer);
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const write = !!opts.method && opts.method !== "GET";
  track(write, 1);
  try { return await run<T>(path, opts); } finally { track(write, -1); }
}

async function run<T>(path: string, opts: { method?: string; body?: unknown }): Promise<T> {
  let res = await send(path, opts);
  if (res.status === 401 && path !== "/auth/login" && path !== "/auth/refresh") {
    refreshing ??= refresh().finally(() => { refreshing = null; });
    if (await refreshing) res = await send(path, opts);
    else if (typeof window !== "undefined") window.location.href = "/login";
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const fallback = res.status >= 500 ? "Something went wrong on our side. Please try again." : "Something went wrong";
    throw new ApiError(res.status, data.error ?? fallback, data.fields, data.details, data.requestId);
  }
  return data as T;
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export function useApi<T = any>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!path) { setLoading(false); return; }
    let live = true;
    setLoading(true);
    api<T>(path)
      .then((d) => { if (live) { setData(d); setError(null); } })
      .catch((e) => { if (live) setError(errorMessage(e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [path, tick]);

  return { data, loading, error, reload: useCallback(() => setTick((t) => t + 1), []) };
}

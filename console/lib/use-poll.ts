"use client";

import { useEffect, useState } from "react";

export interface Polled<T> { data: T | null; error: string | null }

const INTERVAL_MS = 2_000;

/**
 * Repeats a GET while the tab is visible. Each answer replaces the previous one completely, and a failure
 * clears it, so the screen never keeps showing content that could no longer be confirmed.
 */
export function usePoll<T>(path: string | null): Polled<T> {
  const [state, setState] = useState<Polled<T> & { path: string | null }>({ path, data: null, error: null });

  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      clearTimeout(timer);
      if (document.hidden) return;
      try {
        const response = await fetch(`/api/cf/${path}`, { signal: abort.signal, cache: "no-store" });
        const body = await response.json();
        // 409 and 202 are normal freshness answers that carry a status; other failures carry a code.
        const usable = response.ok || typeof body.status === "string";
        setState({ path, data: usable ? body : null, error: usable ? null : (body.message ?? `HTTP ${response.status}`) });
      } catch {
        if (abort.signal.aborted) return;
        setState({ path, data: null, error: "The ContextFence API cannot be reached." });
      }
      timer = setTimeout(tick, INTERVAL_MS);
    };
    void tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      abort.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [path]);

  // Until the first answer for a new path arrives, do not show the answer for the old one.
  return state.path === path ? state : { data: null, error: null };
}

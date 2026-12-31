"use client";

import { useCallback, useEffect, useState } from "react";
import { ACTIONS, type ActionId, type DemoState, type StepResult } from "./live-demo";

const post = (body: object) => fetch("/api/demo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Drives the live system one action at a time. Holds only what the backend reported. */
export function useLiveDemo() {
  const [availability, setAvailability] = useState<DemoState | null>(null);
  const [results, setResults] = useState<StepResult[]>([]);
  const [busy, setBusy] = useState<ActionId | "reset" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [holdEndsAt, setHoldEndsAt] = useState<number | null>(null);

  const probe = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/demo", { cache: "no-store", signal });
      setAvailability(await response.json());
    } catch {
      if (!signal?.aborted) setAvailability({ enabled: false, reason: "This site's own server is not answering." });
    }
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the request, not during the effect
    void probe(abort.signal);
    return () => abort.abort();
  }, [probe]);

  const next = results.length < ACTIONS.length ? ACTIONS[results.length]! : null;

  async function run() {
    if (!next || busy) return;
    setBusy(next.id);
    setProblem(null);
    const first = results[0]?.outcome;
    const held = first?.action === "seed" ? { artifactId: first.read.artifactId, revisionId: first.read.revisionId } : undefined;
    try {
      const response = await post({ step: next.id, workspace: results[0]?.workspace, held });
      const body = await response.json();
      if (!response.ok) {
        const back = ACTIONS.findIndex((a) => a.id === body.restart);
        if (back >= 0) setResults((all) => all.slice(0, back));
        throw new Error(body.message);
      }
      const result = body as StepResult;
      if (result.outcome.action === "hold") setHoldEndsAt(Date.now() + result.outcome.holdSeconds * 1_000);
      if (result.outcome.action === "update") setHoldEndsAt(null);
      setResults((all) => [...all, result]);
    } catch (e) {
      setHoldEndsAt(null);
      setProblem(e instanceof Error ? e.message : "The step failed.");
    } finally {
      setBusy(null);
    }
  }

  async function reset() {
    setBusy("reset");
    setProblem(null);
    try {
      const response = await post({ step: "reset", workspace: results[0]?.workspace });
      if (!response.ok) throw new Error((await response.json()).message);
      setResults([]);
      setHoldEndsAt(null);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "The reset failed.");
    } finally {
      setBusy(null);
      void probe();
    }
  }

  return { availability, results, next, busy, problem, holdEndsAt, workspace: results[0]?.workspace ?? null, run, reset, probe: () => void probe() };
}
export type LiveDemo = ReturnType<typeof useLiveDemo>;

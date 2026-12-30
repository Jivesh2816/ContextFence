"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { GraphView } from "@/components/graph-view";
import { useWorkspace, useWorkspacePath } from "@/components/shell";
import { Timeline } from "@/components/timeline";
import type { Graph } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";

const STEPS = [
  { step: "seed", label: "Seed a workspace", what: "Creates a fictional clinic policy, a store policy and the artifacts derived from them." },
  { step: "hold", label: "Start a slow rebuild", what: "A worker pins version 1 and is held there. The dispatcher is paused too." },
  { step: "update", label: "Update the source", what: "Intake hours change. Dependent artifacts turn stale at once, although nothing was rebuilt." },
  { step: "release", label: "Release the slow worker", what: "It tries to publish its outdated result. The publication is rejected." },
  { step: "resume", label: "Resume the dispatcher", what: "Only affected artifacts rebuild. The store policy answer keeps its revision." },
] as const;

export default function Demo() {
  const workspace = useWorkspace();
  const router = useRouter();
  const { data: graph } = usePoll<Graph>(useWorkspacePath("graph"));
  const [selected, setSelected] = useState<string | null>(null);
  const [next, setNext] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function run(index: number) {
    setBusy(true);
    setProblem(null);
    try {
      const response = await fetch("/api/demo", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: STEPS[index]!.step, workspace: workspace?.id }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message);
      setNext((index + 1) % STEPS.length);
      if (body.workspace !== workspace?.id) router.replace(`/demo?ws=${body.workspace}`);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "The step failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Race demo</h1>
      <p className="lede">Runs against the live local system with fictional documents. Follow the steps in order.</p>
      <ol className="steps">
        {STEPS.map(({ step, label, what }, i) => (
          <li key={step} aria-current={i === next ? "step" : undefined}>
            <button type="button" disabled={busy || i !== next} onClick={() => run(i)}>{label}</button>
            <p>{what}</p>
          </li>
        ))}
      </ol>
      {problem && <p className="notice critical" role="alert">{problem}</p>}
      {graph && graph.sources.length > 0 && <GraphView graph={graph} selected={selected} onSelect={setSelected} />}
      {workspace && <section><h2>What happened</h2><Timeline limit={14} /></section>}
    </>
  );
}

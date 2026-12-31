"use client";

import { Check, LoaderCircle, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { ACTIONS } from "@/lib/live-demo";
import type { Graph } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";
import { useLiveDemo } from "@/lib/use-live-demo";
import { GraphView } from "./graph-view";
import { LiveProblem, LiveResult, LiveStatus } from "./live-result";
import { Timeline } from "./timeline";

export function LiveDemoPage() {
  const demo = useLiveDemo();
  const { results, next, busy, availability, workspace } = demo;
  const ready = availability?.enabled ?? false;
  return (
    <>
      <div className="max-w-3xl">
        <h1 className="text-3xl sm:text-4xl">Force the race yourself</h1>
        <p className="mt-2 text-lg text-muted-foreground">
          You freeze a worker, change the document behind its back and watch what the running system does. Every result below is the backend&apos;s own answer.
        </p>
      </div>
      <div className="mt-6"><LiveStatus demo={demo} /></div>
      <div className="mt-6 grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <ol className="min-w-0">
          {ACTIONS.map((action, i) => {
            const result = results[i];
            const current = ready && next?.id === action.id;
            return (
              <li key={action.id} aria-current={current ? "step" : undefined} className="relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-4 pb-8 last:pb-0">
                {i < ACTIONS.length - 1 && <span aria-hidden className={cn("absolute top-8 bottom-0 left-4 w-px -translate-x-1/2 bg-border", result && "bg-primary")} />}
                <span aria-hidden className={cn("grid size-8 place-items-center rounded-full border bg-card text-sm font-semibold", result && "border-primary text-primary", current && "border-primary bg-primary text-primary-foreground")}>
                  {result ? <Check className="size-4" /> : i + 1}
                </span>
                <div className="min-w-0 pt-0.5">
                  <h2 className="text-lg">{action.label}</h2>
                  {(current || result) ? (
                    <>
                      <dl className="mt-2 space-y-2">
                        <Part title="What you do">{action.doing}</Part>
                        <Part title="What happens inside">{action.inside}</Part>
                        <Part title="Why it matters">{action.why}</Part>
                      </dl>
                      {result && <div className="mt-3"><LiveResult result={result} /></div>}
                      {current && (
                        <div className="mt-4"><LiveProblem demo={demo} />
                        <Button disabled={busy !== null} onClick={() => void demo.run()}>
                          {busy === action.id && <LoaderCircle className="animate-spin" />}
                          {busy === action.id ? "Waiting for the backend" : action.label}
                        </Button></div>
                      )}
                    </>
                  ) : <p className="mt-0.5 text-sm text-muted-foreground">{action.doing}</p>}
                </div>
              </li>
            );
          })}
        </ol>
        <div className="min-w-0 space-y-8 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:self-start lg:overflow-auto">
          {workspace ? <Observed key={workspace} workspace={workspace} /> : (
            <p className="rounded-lg border border-dashed border-input p-6 text-muted-foreground">
              Once the clinic exists, its dependency graph and event log appear here and refresh every two seconds.
            </p>
          )}
          {results.length > 0 && (
            <div className="flex flex-wrap items-center gap-4">
              <Button variant="outline" disabled={busy !== null} onClick={() => void demo.reset()}><RotateCcw />Start over and switch everything back on</Button>
              {!next && <Link className="link" href={`/console?ws=${workspace}`}>Open this workspace in the console</Link>}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <div className="grid gap-x-4 sm:grid-cols-[9.5rem_minmax(0,1fr)]"><dt className="text-sm font-semibold sm:pt-0.5">{title}</dt><dd className="text-muted-foreground">{children}</dd></div>;
}

function Observed({ workspace }: { workspace: string }) {
  const { data: graph, error } = usePoll<Graph>(`workspaces/${workspace}/graph`);
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <>
      <section>
        <h2 className="mb-3 text-lg">State right now</h2>
        {error && <p role="alert" className="text-critical">{error}</p>}
        {graph && <GraphView graph={graph} selected={selected} onSelect={setSelected} />}
      </section>
      <section><h2 className="mb-3 text-lg">Event log</h2><Timeline workspace={workspace} limit={14} /></section>
    </>
  );
}

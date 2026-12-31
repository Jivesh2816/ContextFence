"use client";

import { ArrowLeft, ArrowRight, Check, LoaderCircle, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { liveScene, STORY, type Scene, type StoryStep } from "@/lib/story";
import { useLiveDemo } from "@/lib/use-live-demo";
import { LiveProblem, LiveResult, LiveStatus } from "./live-result";
import { StoryScene } from "./story-scene";

export function Walkthrough({ startLive = false }: { startLive?: boolean }) {
  return (
    <Tabs defaultValue={startLive ? "live" : "illustration"} className="gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-3xl sm:text-4xl">What happens when a fact changes?</h1>
          <p className="mt-2 text-lg text-muted-foreground">Follow one closing time through an AI app, in seven steps. No technical knowledge needed.</p>
        </div>
        <TabsList aria-label="Choose how to follow the walkthrough" className="h-10">
          <TabsTrigger value="illustration" className="px-4">Illustration</TabsTrigger>
          <TabsTrigger value="live" className="px-4">Live system</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="illustration"><Illustration /></TabsContent>
      <TabsContent value="live"><Live /></TabsContent>
    </Tabs>
  );
}

function Illustration() {
  const [index, setIndex] = useState(0);
  const step = STORY[index]!;
  const last = index === STORY.length - 1;
  return (
    <Frame index={index} done={index} onSelect={setIndex} step={step} scene={step.scene} sceneKey={`illustration-${step.id}`}
      label={<><Badge variant="secondary">Illustration</Badge> A drawn example with fictional data. It does not contact ContextFence and measures nothing.</>}
      controls={(
        <>
          <Button variant="outline" disabled={index === 0} onClick={() => setIndex(index - 1)}><ArrowLeft />Back</Button>
          {last
            ? <Button variant="outline" onClick={() => setIndex(0)}><RotateCcw />Start over</Button>
            : <Button onClick={() => setIndex(index + 1)}>Next: {STORY[index + 1]!.short}<ArrowRight /></Button>}
        </>
      )}
      after={last && <WhatNext />} />
  );
}

function Live() {
  const demo = useLiveDemo();
  const { results, next, busy, availability } = demo;
  const [looking, setLooking] = useState<number | null>(null);
  // Follow the newest finished step unless the visitor went back to an earlier one.
  const newest = Math.max(0, results.length - 1);
  const index = looking !== null && looking < results.length ? looking : newest;
  const step = STORY[index]!;
  const result = results[index];
  return (
    <div className="space-y-5">
      <LiveStatus demo={demo} />
      {availability?.enabled && (
        <Frame index={index} done={results.length} onSelect={setLooking} step={step} scene={liveScene(results.slice(0, index + 1))}
          sceneKey={`live-${results.length ? step.id : "start"}`} started={results.length > 0}
          label={<><Badge>Live system</Badge> Real requests to the ContextFence running on this computer. Fictional documents.</>}
          result={result && <LiveResult result={result} />}
          problem={<LiveProblem demo={demo} />}
          controls={(
            <>
              {next && (
                <Button disabled={busy !== null} onClick={() => { setLooking(null); void demo.run(); }}>
                  {busy ? <LoaderCircle className="animate-spin" /> : null}
                  {busy ? "Waiting for the backend" : results.length === 0 ? "Start: read the policy" : `Next: ${STORY[results.length]!.short}`}
                </Button>
              )}
              {results.length > 0 && <Button variant="outline" disabled={busy !== null} onClick={() => { setLooking(null); void demo.reset(); }}><RotateCcw />Start over</Button>}
            </>
          )}
          after={!next && <WhatNext workspace={demo.workspace} />} />
      )}
    </div>
  );
}

function Frame({ index, done, onSelect, step, scene, sceneKey, label, controls, result, problem, after, started = true }: {
  index: number; done: number; onSelect: (i: number) => void; step: StoryStep; scene: Scene; sceneKey: string;
  label: ReactNode; controls: ReactNode; result?: ReactNode; problem?: ReactNode; after?: ReactNode; started?: boolean;
}) {
  const live = sceneKey.startsWith("live");
  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">{label}</p>
      <Stepper index={started ? index : -1} done={done} onSelect={onSelect} reachable={(i) => !live || i < done} />
      <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 max-lg:order-2">
          <div className="rounded-xl border bg-card p-4 sm:p-6"><StoryScene scene={scene} stepKey={sceneKey} /></div>
          {started && <Comparison step={step} />}
        </div>
        <section aria-live="polite" className="lg:sticky lg:top-24 lg:self-start">
          {started ? (
            <>
              <p className="text-sm text-muted-foreground">Step {index + 1} of {STORY.length}</p>
              <h2 className="mt-1 text-2xl">{step.title}</h2>
              <p className="mt-3">{step.happens}</p>
              <h3 className="mt-5 text-sm">Why it matters</h3>
              <p className="mt-1 text-muted-foreground">{step.why}</p>
              {result && <div className="mt-5">{result}</div>}
            </>
          ) : (
            <>
              <h2 className="text-2xl">Run the story for real</h2>
              <p className="mt-3">Each step sends real requests to the system on this computer. The picture and the results show what it answered, including anything unexpected.</p>
            </>
          )}
          <div className="mt-6">{problem}
            {/* On small screens the buttons stay in reach while the picture is in view. */}
            <div className="flex flex-wrap gap-2 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-30 max-lg:border-t max-lg:bg-background max-lg:px-5 max-lg:py-3">{controls}</div>
          </div>
          {after && <div className="mt-6 border-t pt-5">{after}</div>}
        </section>
      </div>
    </div>
  );
}

function Stepper({ index, done, onSelect, reachable }: { index: number; done: number; onSelect: (i: number) => void; reachable: (i: number) => boolean }) {
  return (
    <nav aria-label="Steps">
      <Progress value={((index + 1) / STORY.length) * 100} aria-label="Progress through the walkthrough" className="h-1.5" />
      <ol className="mt-3 grid grid-cols-7 gap-1">
        {STORY.map((s, i) => (
          <li key={s.id}>
            <button type="button" disabled={!reachable(i)} onClick={() => onSelect(i)} aria-current={i === index ? "step" : undefined}
              className={cn("flex w-full flex-col items-center gap-1 rounded-md px-1 py-1.5 text-sm text-muted-foreground enabled:hover:bg-secondary sm:flex-row sm:gap-2",
                i === index && "font-semibold text-foreground")}>
              <span className={cn("grid size-6 shrink-0 place-items-center rounded-full border text-xs font-semibold", i === index ? "border-primary bg-primary text-primary-foreground" : i < done && "border-primary text-primary")}>
                {i < done && i !== index ? <><Check className="size-3.5" aria-hidden /><span className="sr-only">{i + 1}</span></> : i + 1}
              </span>{" "}
              <span className="max-sm:sr-only">{s.short}</span><span className="sr-only">: {s.title}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function Comparison({ step }: { step: StoryStep }) {
  return (
    <dl className="mt-4 grid gap-4 sm:grid-cols-2">
      <div className="rounded-lg bg-secondary p-4">
        <dt className="text-sm font-semibold">Without ContextFence</dt><dd className="mt-1">{step.without}</dd>
      </div>
      <div className="rounded-lg border-2 border-primary bg-card p-4">
        <dt className="text-sm font-semibold text-primary">With ContextFence</dt><dd className="mt-1">{step.withFence}</dd>
      </div>
    </dl>
  );
}

function WhatNext({ workspace }: { workspace?: string | null }) {
  const query = workspace ? `?ws=${workspace}` : "";
  return (
    <>
      <h3 className="text-sm">Where to go from here</h3>
      <ul className="mt-2 space-y-1.5">
        {workspace
          ? <li><Link className="link" href={`/console${query}`}>See what this run left in the console</Link></li>
          : <li><Link className="link" href="/demo">Do the same on a real system</Link></li>}
        <li><Link className="link" href="/benchmark">See what was measured</Link></li>
        <li><Link className="link" href="/learn">Learn how it works inside</Link></li>
      </ul>
    </>
  );
}

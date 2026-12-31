"use client";

import { Check, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { explain, type StepResult } from "@/lib/live-demo";
import type { LiveDemo } from "@/lib/use-live-demo";
import { Notice } from "./notice";

/** What the backend answered for one action: a sentence, and the untouched requests behind it. */
export function LiveResult({ result }: { result: StepResult }) {
  const { text, expected } = explain(result.outcome);
  return (
    <div className="rounded-md border bg-card p-4" data-testid={`result-${result.outcome.action}`}>
      <p className="flex items-center gap-2 text-sm font-semibold">
        {expected ? <Check className="size-4 text-good" aria-hidden /> : <TriangleAlert className="size-4 text-critical" aria-hidden />}
        {expected ? "Reported by the backend" : "The backend reported something unexpected"}
      </p>
      <p className="mt-1">{text}</p>
      <details className="mt-3 text-sm">
        <summary className="font-medium text-primary">Requests and answers ({result.calls.length})</summary>
        <ol className="mt-2 space-y-3">
          {result.calls.map((call, i) => (
            <li key={i}>
              <code className="block"><strong>{call.status}</strong> {call.method} {call.path}</code>
              <pre tabIndex={0} className="mt-1 max-h-56 overflow-auto rounded bg-muted p-2 font-mono text-xs">{JSON.stringify(call.body, null, 2)}</pre>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}

/** Everything around the actions: not available, left paused, failed, or about to run out of time. */
export function LiveStatus({ demo }: { demo: LiveDemo }) {
  const { availability, results, busy, holdEndsAt } = demo;
  if (!availability) return <div role="status"><span className="sr-only">Checking whether the live system answers</span><Skeleton className="h-16 w-full" /></div>;
  if (!availability.enabled) {
    return (
      <Notice tone="warning" title="The live system is not available">
        <p>{availability.reason} Nothing on this page is simulated in its place.</p>
        <p className="mt-2">
          On your own computer, run <code>docker compose up -d --build</code> in the repository and open this page as <code>localhost</code>.
          Until then, the <Link className="link" href="/walkthrough">illustrated walkthrough</Link> shows the same story.
        </p>
        <Button size="sm" variant="outline" className="mt-3" onClick={demo.probe}>Check again</Button>
      </Notice>
    );
  }
  return (
    <div className="space-y-3 empty:hidden">
      {availability.dispatcherPaused && results.length === 0 && (
        <Notice tone="warning" title="An earlier demo was left unfinished">
          <p>The dispatcher is still paused, so nothing on this system is being rebuilt.</p>
          <Button size="sm" variant="outline" className="mt-3" disabled={busy !== null} onClick={demo.reset}>Switch it back on</Button>
        </Notice>
      )}
      {holdEndsAt && <HoldClock endsAt={holdEndsAt} />}
    </div>
  );
}

/** Belongs next to the button of the current step, where the visitor is looking. */
export function LiveProblem({ demo: { problem } }: { demo: LiveDemo }) {
  return problem && <div className="mb-4"><Notice tone="critical" title="The step did not work"><p>{problem} You can try it again.</p></Notice></div>;
}

function HoldClock({ endsAt }: { endsAt: number }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setLeft(Math.max(0, Math.ceil((endsAt - Date.now()) / 1_000))), 500);
    return () => clearInterval(timer);
  }, [endsAt]);
  if (left === null) return null;
  return left > 0
    ? <p className="text-sm text-muted-foreground">The worker stays frozen for about {left} more seconds. Change the policy before that.</p>
    : <p className="text-sm text-warning">The worker has let go by itself. The next step will ask you to start the slow job again.</p>;
}

"use client";

import { useReducer } from "react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { INITIAL, step, type FenceAction } from "@/lib/fence-model";

const LAST = { good: "bg-good-soft text-good", warning: "bg-warning-soft text-warning", neutral: "bg-secondary" };

/** Lets a reader find out which number protects against which mistake. */
export function FenceLab() {
  const [state, act] = useReducer((s: typeof INITIAL, a: FenceAction | "reset") => (a === "reset" ? INITIAL : step(s, a)), INITIAL);
  const { worker } = state;
  const rows = [
    { name: "Source version", now: state.version, pinned: worker?.version },
    { name: "Job generation", now: state.generation, pinned: worker?.generation },
    { name: "Lease", now: state.lease ?? "free", pinned: worker?.lease },
  ];
  return (
    <div className="rounded-xl border bg-card p-5 sm:p-6">
      <p className="mb-4 text-sm text-muted-foreground"><Badge variant="secondary">Illustration</Badge> A small model of the rule, running in your browser.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => act("claim")}>{worker ? "Another worker takes over" : "A worker starts"}</Button>
        <Button variant="outline" onClick={() => act("edit")}>Someone edits the source</Button>
        <Button variant="outline" onClick={() => act("request")}>A new build is requested</Button>
        <Button disabled={!worker} onClick={() => act("publish")}>The worker publishes</Button>
        <Button variant="ghost" onClick={() => act("reset")}>Reset</Button>
      </div>
      <table className="mt-5 w-full text-left [&_td]:pr-4 [&_th]:pr-4">
        <thead className="text-sm text-muted-foreground"><tr className="border-b"><th className="py-2 font-medium">Number</th><th className="font-medium">Now</th><th className="font-medium">What the worker holds</th></tr></thead>
        <tbody>
          {rows.map(({ name, now, pinned }) => (
            <tr key={name} className="border-b">
              <th scope="row" className="py-2.5 font-semibold">{name}</th><td>{now}</td>
              <td className={cn(pinned !== undefined && pinned !== now && "font-semibold text-warning")}>{pinned === undefined ? "–" : `${pinned}${pinned === now ? "" : " (behind)"}`}</td>
            </tr>
          ))}
          <tr><th scope="row" className="py-2.5 font-semibold">Published revision</th><td>#{state.revision}</td><td className="text-sm text-muted-foreground">Changes only when a publication succeeds</td></tr>
        </tbody>
      </table>
      <p role="status" className={cn("mt-4 rounded-md px-4 py-3 font-medium", LAST[state.last.tone])}>{state.last.text}</p>
    </div>
  );
}

"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ArtifactTable } from "@/components/artifact-table";
import { duration, Load, PageHeader, Panel } from "@/components/console-ui";
import { Term } from "@/components/term";
import { Timeline } from "@/components/timeline";
import { useWorkspaceHref, useWorkspacePath, WorkspaceGate } from "@/components/workspace";
import type { Summary } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";

/** A null value means "nothing recorded", which must not look like zero. */
function Tile({ label, value, note }: { label: ReactNode; value: string | number | null; note?: string }) {
  return (
    <div className="bg-card p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={value === null ? "mt-1 text-muted-foreground" : "text-3xl leading-tight font-bold tracking-tight"}>{value ?? "Not recorded"}</dd>
      {note && <dd className="mt-1 text-sm text-muted-foreground">{note}</dd>}
    </div>
  );
}

export default function Overview() {
  return (
    <>
      <PageHeader title="Overview">
        What this ContextFence holds right now. <Term id="fresh">Fresh</Term> artifacts can be read, <Term id="stale">stale</Term> ones are blocked until they are rebuilt.
      </PageHeader>
      <WorkspaceGate><Content /></WorkspaceGate>
    </>
  );
}

function Content() {
  const summary = usePoll<Summary>(useWorkspacePath("metrics/summary"));
  const href = useWorkspaceHref();
  return (
    <>
      <div className="mb-10">
        <Load from={summary}>
          {({ state: s, thisProcess: p }) => (
            <dl className="grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 xl:grid-cols-5">
              <Tile label={<Term id="fresh">Fresh artifacts</Term>} value={`${s.fresh} of ${s.fresh + s.stale + s.missing}`} note={`${s.stale} stale, ${s.missing} missing`} />
              <Tile label="Unfinished jobs" value={s.queuedJobs + s.runningJobs + s.waitingJobs}
                note={s.oldestPendingMs !== null ? `oldest waiting ${duration(s.oldestPendingMs)}` : "queue is empty"} />
              <Tile label="Late results rejected" value={s.rejectedPublications} note="in this workspace" />
              <Tile label={<Term id="guardedRead">Reads blocked</Term>} value={p.readsByStatus.stale ?? 0} note="all workspaces, since API start" />
              <Tile label={<>Guarded read, <Term id="p95">p95</Term></>} value={duration(p.readP95Ms)} note="recent reads, inside the API" />
            </dl>
          )}
        </Load>
      </div>
      <div className="grid gap-x-10 2xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <Panel title="Artifacts" note={<Link className="link" href={href("/graph")}>See how they depend on each other</Link>}><ArtifactTable /></Panel>
        <Panel title="Recent events" note="Select a line to see its recorded fields."><Timeline limit={14} /></Panel>
      </div>
    </>
  );
}

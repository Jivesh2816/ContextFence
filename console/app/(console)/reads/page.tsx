"use client";

import { useState } from "react";
import { Facts, Load, NumHead, Num, PageHeader, Panel } from "@/components/console-ui";
import { FreshnessBadge } from "@/components/status";
import { Term } from "@/components/term";
import { EventList } from "@/components/timeline";
import { useWorkspacePath, WorkspaceGate } from "@/components/workspace";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { reasonText } from "@/lib/describe";
import type { ArtifactRead, ArtifactSummary, Page, Summary, TimelineEvent } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";

export default function Reads() {
  return (
    <>
      <PageHeader title="Guarded reads">
        A <Term id="guardedRead">guarded read</Term> returns text only if one database check confirms every source version. Otherwise the caller gets a status and a reason.
      </PageHeader>
      <WorkspaceGate><Content /></WorkspaceGate>
    </>
  );
}

function Content() {
  const summary = usePoll<Summary>(useWorkspacePath("metrics/summary"));
  const events = usePoll<Page<TimelineEvent>>(useWorkspacePath("events?limit=200"));
  const reads = (d: Page<TimelineEvent>) => d.items.filter((e) => e.type === "READ_BLOCKED" || e.type === "CONTEXT_READ");
  return (
    <>
      <Panel title="Try one"><TryRead /></Panel>
      <Panel title="Outcomes" note="All workspaces, counted since this API process started. This console's own reads are included.">
        <Load from={summary} isEmpty={(s) => Object.keys(s.thisProcess.readsByStatus).length === 0} empty="No reads since the API started.">
          {({ thisProcess: p }) => (
            <Table className="max-w-md">
              <TableHeader><TableRow><TableHead>Outcome</TableHead><NumHead>Reads</NumHead></TableRow></TableHeader>
              <TableBody>
                {Object.entries(p.readsByStatus).map(([status, count]) => <TableRow key={status}><TableCell>{status}</TableCell><Num>{count}</Num></TableRow>)}
              </TableBody>
            </Table>
          )}
        </Load>
      </Panel>
      <Panel title="Recorded reads" note="Blocked reads and the reads of identified agents, from the last 200 events. Ordinary successful reads are counted, not listed.">
        <Load from={events} isEmpty={(d) => reads(d).length === 0} empty="No blocked read and no agent read in the last 200 events.">{(d) => <EventList events={reads(d)} />}</Load>
      </Panel>
    </>
  );
}

function TryRead() {
  const artifacts = usePoll<Page<ArtifactSummary>>(useWorkspacePath("artifacts?limit=200")).data?.items ?? [];
  const [chosen, setChosen] = useState("");
  const [answer, setAnswer] = useState<{ http: number; body: ArtifactRead | { message?: string } } | null>(null);
  const [failed, setFailed] = useState(false);
  const id = artifacts.some((a) => a.id === chosen) ? chosen : artifacts[0]?.id;
  const path = useWorkspacePath(`artifacts/${id}`);

  async function read() {
    setAnswer(null);
    setFailed(false);
    try {
      const response = await fetch(`/api/cf/${path}`, { cache: "no-store" });
      setAnswer({ http: response.status, body: await response.json() });
    } catch {
      setFailed(true);
    }
  }

  const body = answer?.body;
  return (
    <div className="rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">Artifact
          <select value={id ?? ""} onChange={(e) => { setChosen(e.target.value); setAnswer(null); }} className="mt-1 block h-9 rounded-md border border-input bg-background px-2">
            {artifacts.map((a) => <option key={a.id} value={a.id}>{a.slug}</option>)}
          </select>
        </label>
        <Button disabled={!id} onClick={() => void read()}>Read it now</Button>
      </div>
      <div aria-live="polite">
        {failed && <p className="mt-4 text-critical">This site&apos;s own server is not answering.</p>}
        {body && ("status" in body ? (
          <div className="mt-5 space-y-3">
            <FreshnessBadge status={body.status} rebuilding={body.rebuilding} />
            <p className="text-lg">{body.payload?.text ?? `No text was returned${body.reason ? `: ${reasonText(body.reason)}` : ""}.`}</p>
            <Facts items={[
              ["HTTP status", answer.http],
              ...(body.revisionId ? [[<Term key="r" id="revision">Revision</Term>, <code key="i">{body.revisionId}</code>] as [React.ReactNode, React.ReactNode]] : []),
              ...(body.sourceVersions ?? []).map((s): [string, string] => ["Built from", `${s.slug}, version ${s.version}`]),
              ...(body.mismatches ?? []).map((m): [string, string] => ["Mismatch", `${m.slug}: built from version ${m.pinned ?? "unknown"}, current is ${m.current}`]),
            ]} />
          </div>
        ) : <p className="mt-4 text-critical">{(body as { message?: string }).message ?? `Status ${answer.http}`}</p>)}
      </div>
    </div>
  );
}

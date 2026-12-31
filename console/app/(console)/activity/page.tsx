"use client";

import { useState } from "react";
import { Load, PageHeader, Panel } from "@/components/console-ui";
import { JobTable } from "@/components/job-table";
import { Term } from "@/components/term";
import { Timeline } from "@/components/timeline";
import { useWorkspacePath, WorkspaceGate } from "@/components/workspace";
import { Button } from "@/components/ui/button";
import type { ArtifactSummary, Job, Page, SourceNode } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";

export default function Activity() {
  return (
    <>
      <PageHeader title="Jobs and timeline">
        The <Term id="dispatcher">dispatcher</Term> turns source changes into jobs. A worker takes a <Term id="lease">lease</Term> on a job, builds the artifact and asks to publish it.
      </PageHeader>
      <WorkspaceGate><Content /></WorkspaceGate>
    </>
  );
}

function Content() {
  const [subject, setSubject] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const artifacts = usePoll<Page<ArtifactSummary>>(useWorkspacePath("artifacts?limit=200")).data?.items ?? [];
  const sources = usePoll<Page<SourceNode>>(useWorkspacePath("sources?limit=200")).data?.items ?? [];
  const artifactFilter = artifacts.some((a) => a.id === subject) ? `&artifactId=${subject}` : "";
  const sourceFilter = sources.some((s) => s.id === subject) ? `&sourceId=${subject}` : "";
  const jobs = usePoll<Page<Job>>(useWorkspacePath(`jobs?limit=50${artifactFilter}`));
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <label className="text-sm">Show{" "}
          <select value={subject} onChange={(e) => { setSubject(e.target.value); setJob(null); }} className="ml-1 h-9 rounded-md border border-input bg-card px-2">
            <option value="">everything</option>
            <optgroup label="Artifacts">{artifacts.map((a) => <option key={a.id} value={a.id}>{a.slug}</option>)}</optgroup>
            <optgroup label="Sources">{sources.map((s) => <option key={s.id} value={s.id}>{s.slug}</option>)}</optgroup>
          </select>
        </label>
        {job && <Button size="sm" variant="outline" onClick={() => setJob(null)}>Clear job filter: {job.artifactSlug}, generation {job.generation}</Button>}
      </div>
      <Panel title="Jobs" note="The newest 50. Select one to see its lease and times.">
        <Load from={jobs} isEmpty={(d) => d.items.length === 0} empty="No jobs.">{(d) => <JobTable jobs={d.items} onFilter={setJob} />}</Load>
      </Panel>
      <Panel title="Timeline" note="Select a line to see its recorded fields, including the trace if tracing was on."><Timeline filter={job ? `&jobId=${job.id}` : artifactFilter || sourceFilter} /></Panel>
    </>
  );
}

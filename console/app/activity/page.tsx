"use client";

import { useState } from "react";
import { AgentSessions } from "@/components/agent-sessions";
import { NoWorkspace, useWorkspace, useWorkspacePath } from "@/components/shell";
import { JobBadge } from "@/components/status";
import { Timeline } from "@/components/timeline";
import { reasonText } from "@/lib/describe";
import type { ArtifactSummary, Job, Page, SourceNode } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";

export default function Activity() {
  const workspace = useWorkspace();
  const [subject, setSubject] = useState("");
  const artifacts = usePoll<Page<ArtifactSummary>>(useWorkspacePath("artifacts?limit=200")).data?.items ?? [];
  const sources = usePoll<Page<SourceNode>>(useWorkspacePath("sources?limit=200")).data?.items ?? [];
  const [job, setJob] = useState<Job | null>(null);
  const artifactFilter = artifacts.some((a) => a.id === subject) ? `&artifactId=${subject}` : "";
  const sourceFilter = sources.some((s) => s.id === subject) ? `&sourceId=${subject}` : "";
  const jobs = usePoll<Page<Job>>(useWorkspacePath(`jobs?limit=50${artifactFilter}`));
  if (!workspace) return <NoWorkspace />;

  return (
    <>
      <h1>Jobs and timeline</h1>
      <div className="filters">
        <label>Show <select value={subject} onChange={(e) => { setSubject(e.target.value); setJob(null); }}>
          <option value="">everything</option>
          <optgroup label="Artifacts">{artifacts.map((a) => <option key={a.id} value={a.id}>{a.slug}</option>)}</optgroup>
          <optgroup label="Sources">{sources.map((s) => <option key={s.id} value={s.id}>{s.slug}</option>)}</optgroup>
        </select></label>
        {job && <button type="button" onClick={() => setJob(null)}>Clear job filter: {job.artifactSlug}, generation {job.generation}</button>}
      </div>
      <div className="columns">
        <section>
          <h2>Jobs</h2>
          {jobs.data?.items.length ? (
            <table>
              <thead><tr><th>Artifact</th><th className="num">Generation</th><th>State</th><th className="num">Attempts</th><th>Reason</th></tr></thead>
              <tbody>{jobs.data.items.map((j) => (
                <tr key={j.id} className={job?.id === j.id ? "selected" : undefined}>
                  <td><button type="button" className="link" onClick={() => setJob(j)}>{j.artifactSlug}</button></td>
                  <td className="num">{j.generation}</td><td><JobBadge state={j.state} /></td>
                  <td className="num">{j.attemptCount}</td><td className="muted">{reasonText(j.lastReason)}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : <p className="empty">No jobs.</p>}
        </section>
        <section><h2>Timeline</h2><Timeline filter={job ? `&jobId=${job.id}` : artifactFilter || sourceFilter} /></section>
      </div>
      <section><h2>Agent context checks</h2><AgentSessions /></section>
    </>
  );
}

"use client";

import { useParams } from "next/navigation";
import { ManifestTable } from "@/components/lineage";
import { NoWorkspace, useWorkspace, useWorkspacePath } from "@/components/shell";
import { FreshnessBadge, JobBadge } from "@/components/status";
import { Timeline } from "@/components/timeline";
import { reasonText } from "@/lib/describe";
import type { ArtifactRead, ArtifactSummary, Job, Lineage, Page } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";

export default function ArtifactPage() {
  const { id } = useParams<{ id: string }>();
  const workspace = useWorkspace();
  const read = usePoll<ArtifactRead>(useWorkspacePath(`artifacts/${id}`));
  const lineage = usePoll<Lineage>(useWorkspacePath(`artifacts/${id}/lineage`)).data;
  const jobs = usePoll<Page<Job>>(useWorkspacePath(`jobs?artifactId=${id}&limit=10`)).data;
  const summary = usePoll<Page<ArtifactSummary>>(useWorkspacePath("artifacts?limit=200")).data?.items.find((a) => a.id === id);
  if (!workspace) return <NoWorkspace />;
  if (read.error) return <p className="notice critical">{read.error}</p>;
  const { data } = read;

  return (
    <>
      <h1>{summary?.slug ?? "Artifact"}</h1>
      {data && (
        <section className="payload">
          <p><FreshnessBadge status={data.status} rebuilding={data.rebuilding} /></p>
          {data.status === "FRESH" && data.payload ? (
            <>
              <blockquote>{data.payload.text}</blockquote>
              <p className="muted">
                Checked against current sources at {new Date(data.validatedAt!).toLocaleTimeString()}. A source may have changed since then.
              </p>
            </>
          ) : <p>Content withheld{data.reason && data.reason !== "NOT_PUBLISHED" ? `: ${reasonText(data.reason)}.` : ": nothing has been published yet."}</p>}
        </section>
      )}
      <div className="columns">
        <section>
          <h2>Lineage</h2>
          {lineage && (
            <>
              <ManifestTable lineage={lineage} />
              {lineage.directArtifacts.length > 0 && (
                <table>
                  <caption>Exact parent revisions it was built from</caption>
                  <thead><tr><th>Artifact</th><th className="num">Generation</th><th>Revision</th></tr></thead>
                  <tbody>{lineage.directArtifacts.map((p) => (
                    <tr key={p.revisionId}><td>{p.slug}</td><td className="num">{p.generation}</td><td><code>{p.revisionId.slice(0, 8)}</code></td></tr>
                  ))}</tbody>
                </table>
              )}
              {lineage.revisionId && <p className="muted">Active revision <code>{lineage.revisionId}</code></p>}
            </>
          )}
          <h2>Builds</h2>
          <JobTable jobs={jobs?.items ?? []} />
        </section>
        <section><h2>Events</h2><Timeline limit={20} filter={`&artifactId=${id}`} /></section>
      </div>
    </>
  );
}

function JobTable({ jobs }: { jobs: Job[] }) {
  return (
    <table>
      <thead><tr><th className="num">Generation</th><th>State</th><th className="num">Attempts</th><th>Reason</th></tr></thead>
      <tbody>{jobs.map((j) => (
        <tr key={j.id}><td className="num">{j.generation}</td><td><JobBadge state={j.state} /></td><td className="num">{j.attemptCount}</td>
          <td className="muted">{reasonText(j.lastReason)}</td></tr>
      ))}</tbody>
    </table>
  );
}

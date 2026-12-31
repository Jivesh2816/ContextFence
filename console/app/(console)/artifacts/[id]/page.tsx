"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { dateTime, Facts, Load, PageHeader, Panel } from "@/components/console-ui";
import { JobTable } from "@/components/job-table";
import { ManifestTable } from "@/components/lineage";
import { FreshnessBadge } from "@/components/status";
import { Term } from "@/components/term";
import { Timeline } from "@/components/timeline";
import { useWorkspaceHref, useWorkspacePath, WorkspaceGate } from "@/components/workspace";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { reasonText } from "@/lib/describe";
import type { ArtifactRead, ArtifactSummary, Job, Lineage, Page, TimelineEvent } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";

export default function ArtifactPage() {
  return <WorkspaceGate><Content /></WorkspaceGate>;
}

function Content() {
  const { id } = useParams<{ id: string }>();
  const read = usePoll<ArtifactRead>(useWorkspacePath(`artifacts/${id}`));
  const lineage = usePoll<Lineage>(useWorkspacePath(`artifacts/${id}/lineage`));
  const jobs = usePoll<Page<Job>>(useWorkspacePath(`jobs?artifactId=${id}&limit=20`));
  const events = usePoll<Page<TimelineEvent>>(useWorkspacePath(`events?artifactId=${id}&limit=200`));
  const summary = usePoll<Page<ArtifactSummary>>(useWorkspacePath("artifacts?limit=200")).data?.items.find((a) => a.id === id);
  const href = useWorkspaceHref();
  return (
    <>
      <p className="mb-3 text-sm"><Link className="link" href={href("/artifacts")}>All artifacts</Link></p>
      <PageHeader title={summary?.slug ?? "Artifact"}>
        This page repeats a <Term id="guardedRead">guarded read</Term> every two seconds. It shows text only while the check succeeds.
      </PageHeader>
      <div className="mb-10">
        <Load from={read}>
          {(data) => (
            <div className="rounded-xl border bg-card p-5">
              <FreshnessBadge status={data.status} rebuilding={data.rebuilding} />
              {data.status === "FRESH" && data.payload ? (
                <>
                  <blockquote className="mt-3 max-w-prose text-xl leading-relaxed whitespace-pre-line">{data.payload.text}</blockquote>
                  <p className="mt-3 text-sm text-muted-foreground">
                    Checked against current sources at {dateTime(data.validatedAt)}. A source may have changed since then.
                  </p>
                </>
              ) : <p className="mt-3">Content withheld{data.reason && data.reason !== "NOT_PUBLISHED" ? `: ${reasonText(data.reason)}.` : ": nothing has been published yet."}</p>}
            </div>
          )}
        </Load>
      </div>
      <div className="grid gap-x-10 2xl:grid-cols-2">
        <Panel title="Dependency manifest" note={<>The <Term id="manifest">manifest</Term> lists every source version behind the active revision. One mismatch blocks the read.</>}>
          <Load from={lineage}>
            {(l) => (
              <>
                <ManifestTable lineage={l} />
                <details className="mt-3 text-sm">
                  <summary className="font-medium text-primary">Exact inputs of the active revision</summary>
                  <div className="mt-3"><Facts items={[
                    ["Active revision", l.revisionId && <code>{l.revisionId}</code>],
                    [<Term key="g" id="generation">Generation</Term>, l.generation],
                    ...l.directSources.map((s): [string, React.ReactNode] => ["Direct source", `${s.slug}, version ${s.version}`]),
                    ...l.directArtifacts.map((p): [string, React.ReactNode] => ["Parent artifact", <>{p.slug}, generation {p.generation}, <code>{p.revisionId}</code></>]),
                  ]} /></div>
                </details>
              </>
            )}
          </Load>
        </Panel>
        <Panel title="Published revisions" note="From the last 200 events of this artifact, newest first.">
          <Load from={events} isEmpty={(d) => !d.items.some(isPublication)} empty="No publication in the recent events.">
            {(d) => (
              <Table>
                <TableHeader><TableRow><TableHead>Generation</TableHead><TableHead>Revision</TableHead><TableHead>Published</TableHead></TableRow></TableHeader>
                <TableBody>{d.items.filter(isPublication).map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>{String(e.metadata.generation)}</TableCell>
                    <TableCell><code>{String(e.metadata.revisionId).slice(0, 8)}</code>{e.metadata.revisionId === lineage.data?.revisionId && " (active)"}</TableCell>
                    <TableCell className="text-muted-foreground">{dateTime(e.createdAt)}</TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
            )}
          </Load>
        </Panel>
      </div>
      <Panel title="Builds" note="Select a build to see its lease, attempts and times.">
        <Load from={jobs} isEmpty={(d) => d.items.length === 0} empty="No builds yet.">{(d) => <JobTable jobs={d.items} />}</Load>
      </Panel>
      <Panel title="Events"><Timeline limit={20} filter={`&artifactId=${id}`} /></Panel>
    </>
  );
}

const isPublication = (e: TimelineEvent) => e.type === "REVISION_PUBLISHED";

"use client";

import Link from "next/link";
import { useState } from "react";
import { Load, PageHeader } from "@/components/console-ui";
import { GraphView } from "@/components/graph-view";
import { ManifestTable } from "@/components/lineage";
import { FreshnessBadge } from "@/components/status";
import { Term } from "@/components/term";
import { useWorkspaceHref, useWorkspacePath, WorkspaceGate } from "@/components/workspace";
import type { ArtifactSummary, Graph, Lineage } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";

export default function GraphPage() {
  return (
    <>
      <PageHeader title="Dependency graph">
        <Term id="source">Sources</Term> on the left feed the <Term id="artifact">artifacts</Term> to their right. Select one to see what it depends on and what depends on it.
      </PageHeader>
      <WorkspaceGate><Content /></WorkspaceGate>
    </>
  );
}

function Content() {
  const graph = usePoll<Graph>(useWorkspacePath("graph"));
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <Load from={graph} isEmpty={(g) => g.sources.length === 0} empty="Nothing registered yet.">
      {(g) => {
        const artifact = g.artifacts.find((a) => a.id === selected);
        const source = g.sources.find((s) => s.id === selected);
        const names = new Map([...g.sources, ...g.artifacts].map((n) => [n.id, n.slug]));
        return (
          <>
            <GraphView graph={g} selected={selected} onSelect={setSelected} />
            <p className="mt-3 text-sm text-muted-foreground">Square corners are sources, round corners are artifacts. Yellow lines lead to artifacts built from an older version.</p>
            <section aria-live="polite" className="mt-6">
              {artifact ? <ArtifactDetails artifact={artifact} /> : source ? (
                <div className="rounded-xl border bg-card p-5">
                  <h2 className="text-xl">{source.slug}</h2>
                  <p className="mt-1">Source, current <Term id="version">version</Term> {source.currentVersion}</p>
                  <p className="mt-2 text-muted-foreground">Used directly by {g.edges.filter((e) => e.from === source.id).map((e) => names.get(e.to)).join(", ") || "nothing"}</p>
                </div>
              ) : <p className="text-muted-foreground">Nothing selected.</p>}
            </section>
          </>
        );
      }}
    </Load>
  );
}

function ArtifactDetails({ artifact: a }: { artifact: ArtifactSummary }) {
  const lineage = usePoll<Lineage>(useWorkspacePath(`artifacts/${a.id}/lineage`));
  const href = useWorkspaceHref();
  return (
    <div className="rounded-xl border bg-card p-5">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-xl">{a.slug}</h2><FreshnessBadge status={a.status} rebuilding={a.rebuilding} />
        <Link className="link ml-auto" href={href(`/artifacts/${a.id}`)}>Open artifact</Link>
      </div>
      <Load from={lineage}>{(l) => <ManifestTable lineage={l} />}</Load>
    </div>
  );
}

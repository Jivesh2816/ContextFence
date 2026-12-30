"use client";

import Link from "next/link";
import { useState } from "react";
import { GraphView } from "@/components/graph-view";
import { ManifestTable } from "@/components/lineage";
import { NoWorkspace, useWorkspace, useWorkspaceHref, useWorkspacePath } from "@/components/shell";
import { FreshnessBadge } from "@/components/status";
import type { Graph, Lineage } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";

export default function GraphPage() {
  const workspace = useWorkspace();
  const { data: graph, error } = usePoll<Graph>(useWorkspacePath("graph"));
  const [selected, setSelected] = useState<string | null>(null);
  if (!workspace) return <NoWorkspace />;
  const artifact = graph?.artifacts.find((a) => a.id === selected);
  const source = graph?.sources.find((s) => s.id === selected);
  const names = new Map([...(graph?.sources ?? []), ...(graph?.artifacts ?? [])].map((n) => [n.id, n.slug]));

  return (
    <>
      <h1>Dependencies</h1>
      <p className="lede">Sources on the left feed the artifacts to their right. Select one to see what it depends on and what depends on it.</p>
      {error && <p className="notice critical">{error}</p>}
      <div className="with-aside">
        {graph && (graph.sources.length ? <GraphView graph={graph} selected={selected} onSelect={setSelected} /> : <p className="empty">Nothing registered yet.</p>)}
        <aside aria-live="polite">
          {artifact ? <ArtifactAside id={artifact.id} slug={artifact.slug} status={artifact.status} rebuilding={artifact.rebuilding} />
            : source ? (
              <>
                <h2>{source.slug}</h2>
                <p>Source, current version {source.currentVersion}</p>
                <h3>Used directly by</h3>
                <ul>{graph!.edges.filter((e) => e.from === source.id).map((e) => <li key={e.to}>{names.get(e.to)}</li>)}</ul>
              </>
            ) : <p className="muted">Nothing selected.</p>}
        </aside>
      </div>
    </>
  );
}

function ArtifactAside({ id, slug, status, rebuilding }: { id: string; slug: string; status: Graph["artifacts"][0]["status"]; rebuilding: boolean }) {
  const { data } = usePoll<Lineage>(useWorkspacePath(`artifacts/${id}/lineage`));
  const href = useWorkspaceHref();
  return (
    <>
      <h2>{slug}</h2>
      <p><FreshnessBadge status={status} rebuilding={rebuilding} /></p>
      {data && <ManifestTable lineage={data} />}
      <p><Link href={href(`/artifacts/${id}`)}>Open artifact</Link></p>
    </>
  );
}

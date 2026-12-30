"use client";

import Link from "next/link";
import { NoWorkspace, useWorkspace, useWorkspaceHref, useWorkspacePath } from "@/components/shell";
import { FreshnessBadge } from "@/components/status";
import { Timeline } from "@/components/timeline";
import type { ArtifactSummary, Page, Summary } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";

/** A null value means "nothing recorded", which must not look like zero. */
function Tile({ label, value, note }: { label: string; value: string | number | null; note?: string }) {
  return (
    <div className="tile">
      <dt>{label}</dt>
      <dd>{value ?? <span className="muted none">Not recorded</span>}</dd>
      {note && <p className="muted">{note}</p>}
    </div>
  );
}

const duration = (ms: number | null) =>
  ms === null ? null : ms < 1000 ? `${ms.toFixed(ms < 10 ? 1 : 0)} ms` : `${(ms / 1000).toFixed(1)} s`;

export default function Overview() {
  const workspace = useWorkspace();
  const { data, error } = usePoll<Summary>(useWorkspacePath("metrics/summary"));
  const artifacts = usePoll<Page<ArtifactSummary>>(useWorkspacePath("artifacts?limit=200")).data;
  const href = useWorkspaceHref();
  if (!workspace) return <NoWorkspace />;
  const s = data?.state;
  const p = data?.thisProcess;
  const unfinished = s ? s.queuedJobs + s.runningJobs + s.waitingJobs : null;

  return (
    <>
      <h1>Overview</h1>
      {error && <p className="notice critical">{error}</p>}
      <dl className="tiles">
        <Tile label="Fresh artifacts" value={s ? `${s.fresh} of ${s.fresh + s.stale + s.missing}` : null}
          note={s ? `${s.stale} stale, ${s.missing} missing` : undefined} />
        <Tile label="Unfinished jobs" value={unfinished}
          note={s?.oldestPendingMs != null ? `oldest waiting ${duration(s.oldestPendingMs)}` : "queue is empty"} />
        <Tile label="Late results rejected" value={s?.rejectedPublications ?? null} note="in this workspace" />
        <Tile label="Reads blocked" value={p ? (p.readsByStatus.stale ?? 0) : null} note="all workspaces, since API start" />
        <Tile label="Guarded read, p95" value={duration(p?.readP95Ms ?? null)} note="recent reads, inside the API" />
      </dl>
      <div className="columns">
        <section>
          <h2>Artifacts</h2>
          {artifacts?.items.length ? (
            <table>
              <thead><tr><th>Artifact</th><th>State</th><th>Recipe</th><th className="num">Generation</th></tr></thead>
              <tbody>
                {artifacts.items.map((a) => (
                  <tr key={a.id}>
                    <td><Link href={href(`/artifacts/${a.id}`)}>{a.slug}</Link></td>
                    <td><FreshnessBadge status={a.status} rebuilding={a.rebuilding} /></td>
                    <td className="muted">{a.recipeType.toLowerCase().replace("_", " ")}</td>
                    <td className="num">{a.generation ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="empty">No artifacts registered.</p>}
        </section>
        <section><h2>Recent events</h2><Timeline limit={14} /></section>
      </div>
    </>
  );
}

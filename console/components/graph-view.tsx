"use client";

import { useMemo } from "react";
import { layoutGraph, NODE, relatedTo } from "@/lib/graph-layout";
import type { Graph } from "@/lib/types";
import { FRESHNESS } from "./status";

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function GraphView({ graph, selected, onSelect }: {
  graph: Graph; selected: string | null; onSelect: (id: string | null) => void;
}) {
  const layout = useMemo(() => layoutGraph(graph), [graph]);
  const related = useMemo(() => (selected ? relatedTo(selected, graph.edges) : null), [selected, graph.edges]);
  const stale = new Set(graph.artifacts.filter((a) => a.status === "STALE").map((a) => a.id));
  const faded = (...ids: string[]) => (related && !ids.every((id) => related.has(id)) ? "faded" : "");

  const node = (id: string, title: string, detail: string, kind: string, icon?: { icon: string; tone: string }) => {
    const at = layout.nodes.get(id)!;
    const toggle = () => onSelect(selected === id ? null : id);
    return (
      <g key={id} transform={`translate(${at.x} ${at.y})`} className={`node ${kind} ${faded(id)}`}
        role="button" tabIndex={0} aria-pressed={selected === id} aria-label={`${title}, ${detail}`} onClick={toggle}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }}>
        <title>{`${title}\n${detail}`}</title>
        <rect width={NODE.width} height={NODE.height} rx={kind === "source" ? 4 : 10} />
        <text x={14} y={24} className="name">{clip(title, 24)}</text>
        {icon && <><circle cx={21} cy={41} r={7} className={`fill-${icon.tone}`} /><text x={21} y={44.5} className="glyph">{icon.icon}</text></>}
        <text x={icon ? 34 : 14} y={45} className="detail">{detail}</text>
      </g>
    );
  };

  return (
    <div className="graph" onKeyDown={(e) => e.key === "Escape" && onSelect(null)}>
      <svg viewBox={`-4 -4 ${layout.width + 8} ${layout.height + 8}`} width={layout.width + 8} height={layout.height + 8} aria-label="Dependency graph">
        {graph.edges.map(({ from, to, outdated }) => {
          const a = layout.nodes.get(from)!;
          const b = layout.nodes.get(to)!;
          const [x1, y1, x2, y2] = [a.x + NODE.width, a.y + NODE.height / 2, b.x, b.y + NODE.height / 2];
          const mid = (x1 + x2) / 2;
          return <path key={`${from}-${to}`} d={`M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`}
            className={`edge ${outdated || (stale.has(from) && stale.has(to)) ? "stale" : ""} ${faded(from, to)}`} />;
        })}
        {graph.sources.map((s) => node(s.id, s.slug, `Source, version ${s.currentVersion}`, "source"))}
        {graph.artifacts.map((a) => node(a.id, a.slug,
          `${FRESHNESS[a.status].label}${a.generation ? `, generation ${a.generation}` : ""}`, "artifact", FRESHNESS[a.status]))}
      </svg>
    </div>
  );
}

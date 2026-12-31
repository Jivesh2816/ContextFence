"use client";

import { useMemo } from "react";
import { connect } from "@/lib/diagram";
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
  const box = (id: string) => ({ ...layout.nodes.get(id)!, w: NODE.width, h: NODE.height });

  const node = (id: string, title: string, detail: string, state?: (typeof FRESHNESS)["FRESH"]) => {
    const at = layout.nodes.get(id)!;
    const toggle = () => onSelect(selected === id ? null : id);
    return (
      <g key={id} transform={`translate(${at.x} ${at.y})`} className={`node ${faded(id)}`}
        role="button" tabIndex={0} aria-pressed={selected === id} aria-label={`${title} ${state ? `${state.label} ` : ""}${detail}`} onClick={toggle}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }}>
        <title>{`${title}\n${detail}`}</title>
        <rect width={NODE.width} height={NODE.height} rx={state ? 10 : 3} className={`box ${state?.tone ?? ""}`} />
        <text x={14} y={24} fontSize={14} fontWeight={700}>{`${clip(title, 23)} `}</text>
        <text x={14} y={45} fontSize={13}>
          {state && <tspan aria-hidden fontWeight={700} className={`tone-${state.tone}`}>{state.icon} </tspan>}
          {state && <tspan fontWeight={700} className={`tone-${state.tone}`}>{state.label} </tspan>}
          <tspan className="sub">{detail}</tspan>
        </text>
      </g>
    );
  };

  return (
    <div className="overflow-auto rounded-xl border bg-card p-4 sm:p-5" onKeyDown={(e) => e.key === "Escape" && onSelect(null)}>
      <svg viewBox={`-4 -4 ${layout.width + 8} ${layout.height + 8}`} width={layout.width + 8} height={layout.height + 8}
        className="dia block h-auto max-w-full min-w-[560px]" role="group" aria-label="Dependency graph">
        {graph.edges.map(({ from, to, outdated }) => (
          <path key={`${from}-${to}`} d={connect(box(from), box(to))} className={`wire ${outdated || (stale.has(from) && stale.has(to)) ? "stale" : ""} ${faded(from, to)}`} />
        ))}
        {graph.sources.map((s) => node(s.id, s.slug, `Source, version ${s.currentVersion}`))}
        {graph.artifacts.map((a) => node(a.id, a.slug, a.generation ? `generation ${a.generation}` : "", FRESHNESS[a.status]))}
      </svg>
    </div>
  );
}

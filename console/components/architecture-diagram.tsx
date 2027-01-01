"use client";

import { useState } from "react";
import { LINKS, PARTS, type PartId } from "@/lib/architecture";
import { connect } from "@/lib/diagram";
import { source } from "@/lib/site";

const SIZE = { wide: [1008, 370], tall: [368, 674] } as const;

export function ArchitectureDiagram() {
  const [selected, setSelected] = useState<PartId>("api");
  const part = PARTS.find((p) => p.id === selected)!;
  const near = new Set(LINKS.filter((l) => l.includes(selected)).flat());
  return (
    <div className="rounded-xl border bg-card p-4 sm:p-6">
      {(["wide", "tall"] as const).map((layout) => (
        <svg key={layout} viewBox={`0 0 ${SIZE[layout].join(" ")}`} role="group" aria-label="Architecture. Select a component to read about it."
          className={`dia w-full ${layout === "wide" ? "hidden md:block" : "mx-auto max-w-md md:hidden"}`}>
          {LINKS.map(([from, to]) => (
            <path key={from + to} className={`wire ${from === selected || to === selected ? "active" : ""} ${from === "agent" || to === "otel" ? "dashed" : ""}`}
              d={connect(PARTS.find((p) => p.id === from)![layout], PARTS.find((p) => p.id === to)![layout])} />
          ))}
          {PARTS.map((p) => {
            const { x, y, w, h } = p[layout];
            return (
              <g key={p.id} transform={`translate(${x} ${y})`} role="button" tabIndex={0} aria-pressed={p.id === selected} aria-label={`${p.name} ${p.role}`}
                className={`node ${p.id === selected || near.has(p.id) ? "" : "opacity-70"}`} onClick={() => setSelected(p.id)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected(p.id); } }}>
                <rect width={w} height={h} rx={9} className={`box ${p.id === "postgres" ? "primary" : ""}`} />
                <text x={14} y={28} fontSize={15} fontWeight={700}>{`${p.name} `}</text>
                <text x={14} y={49} fontSize={13} className="sub">{p.role}</text>
              </g>
            );
          })}
        </svg>
      ))}
      <div aria-live="polite" className="mt-6 border-t pt-5">
        <h3 className="text-xl">{part.name}</h3>
        <p className="mt-2 max-w-3xl">{part.text}</p>
        <p className="mt-2 max-w-3xl text-muted-foreground">{part.detail}</p>
        <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {part.files.map((f) => <li key={f}><a className="link" href={source(f)}><code>{f.split("/").at(-1)}</code></a></li>)}
        </ul>
      </div>
    </div>
  );
}

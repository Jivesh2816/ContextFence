"use client";

import type { Lineage } from "@/lib/types";

export function ManifestTable({ lineage }: { lineage: Lineage }) {
  return (
    <table>
      <caption>Source versions behind this revision</caption>
      <thead><tr><th>Source</th><th className="num">Built from</th><th className="num">Current</th><th>Match</th></tr></thead>
      <tbody>
        {lineage.manifest.map((m) => (
          <tr key={m.sourceId}>
            <td>{m.slug}</td>
            <td className="num">{m.pinned === null ? "–" : `v${m.pinned}`}</td>
            <td className="num">v{m.current}</td>
            <td>{m.matches ? "Yes" : <strong>No</strong>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

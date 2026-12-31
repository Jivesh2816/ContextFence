"use client";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Lineage } from "@/lib/types";
import { Num, NumHead } from "./console-ui";

export function ManifestTable({ lineage }: { lineage: Pick<Lineage, "manifest"> }) {
  return (
    <Table aria-label="Source versions behind this revision">
      <TableHeader><TableRow><TableHead>Source</TableHead><NumHead>Built from</NumHead><NumHead>Current</NumHead><TableHead>Match</TableHead></TableRow></TableHeader>
      <TableBody>
        {lineage.manifest.map((m) => (
          <TableRow key={m.sourceId}>
            <TableCell>{m.slug}</TableCell>
            <Num>{m.pinned === null ? "–" : `v${m.pinned}`}</Num>
            <Num>v{m.current}</Num>
            <TableCell>{m.matches ? "Yes" : <strong className="text-warning">No</strong>}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

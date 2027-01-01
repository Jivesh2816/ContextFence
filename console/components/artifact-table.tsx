"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ArtifactSummary, Freshness, Page } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";
import { dateTime, Load, Num, NumHead } from "./console-ui";
import { FRESHNESS, FreshnessBadge } from "./status";
import { Term } from "./term";
import { useWorkspaceHref, useWorkspacePath } from "./workspace";

export function ArtifactTable({ detailed = false }: { detailed?: boolean }) {
  const artifacts = usePoll<Page<ArtifactSummary>>(useWorkspacePath("artifacts?limit=200"));
  const href = useWorkspaceHref();
  const [only, setOnly] = useState<Freshness | null>(null);
  return (
    <Load from={artifacts} isEmpty={(d) => d.items.length === 0} empty="No artifacts registered.">
      {({ items }) => (
        <>
          {detailed && (
            <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter by state">
              {([null, "FRESH", "STALE", "MISSING"] as const).map((state) => (
                <Button key={state ?? "all"} size="sm" variant={only === state ? "default" : "outline"} aria-pressed={only === state} onClick={() => setOnly(state)}>
                  {state ? FRESHNESS[state].label : "All"} {state ? items.filter((a) => a.status === state).length : items.length}
                </Button>
              ))}
            </div>
          )}
          <Table>
            <TableHeader><TableRow>
              <TableHead>Artifact</TableHead><TableHead>State</TableHead><TableHead><Term id="recipe">Recipe</Term></TableHead>
              <NumHead><Term id="generation">Generation</Term></NumHead>
              {detailed && <><NumHead>Requested</NumHead><TableHead><Term id="revision">Active revision</Term></TableHead><TableHead>Published</TableHead></>}
            </TableRow></TableHeader>
            <TableBody>
              {items.filter((a) => !only || a.status === only).map((a) => (
                <TableRow key={a.id}>
                  <TableCell><Link className="link" href={href(`/artifacts/${a.id}`)}>{a.slug}</Link></TableCell>
                  <TableCell><FreshnessBadge status={a.status} rebuilding={a.rebuilding} /></TableCell>
                  <TableCell className="text-muted-foreground">{a.recipeType.toLowerCase().replace("_", " ")}</TableCell>
                  <Num>{a.generation ?? "–"}</Num>
                  {detailed && <><Num>{a.desiredGeneration}</Num><TableCell><code>{a.activeRevisionId?.slice(0, 8) ?? "none"}</code></TableCell><TableCell className="text-muted-foreground">{dateTime(a.publishedAt) ?? "–"}</TableCell></>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
    </Load>
  );
}

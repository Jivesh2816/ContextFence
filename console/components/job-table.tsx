"use client";

import { ChevronRight } from "lucide-react";
import { Fragment, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { reasonText } from "@/lib/describe";
import type { Job } from "@/lib/types";
import { dateTime, Facts, Num, NumHead } from "./console-ui";
import { JobBadge } from "./status";
import { Term } from "./term";

/** Whether a worker owns the job. The API never returns the lease token itself. */
function leaseText(job: Job): string {
  if (job.state !== "RUNNING") return "none, no worker owns this job";
  return job.leaseExpiresAt ? `held by one worker until ${dateTime(job.leaseExpiresAt)}, unless renewed` : "not recorded";
}

export function JobTable({ jobs, onFilter }: { jobs: Job[]; onFilter?: (job: Job) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Table>
      <TableHeader><TableRow>
        <TableHead>Artifact</TableHead><NumHead><Term id="generation">Generation</Term></NumHead><TableHead>State</TableHead>
        <NumHead><Term id="attempt">Attempts</Term></NumHead><TableHead>Reason</TableHead>
      </TableRow></TableHeader>
      <TableBody>{jobs.map((j) => (
        <Fragment key={j.id}>
          <TableRow>
            <TableCell>
              <button type="button" aria-expanded={open === j.id} onClick={() => setOpen(open === j.id ? null : j.id)} className="flex items-center gap-1 font-medium text-primary hover:underline">
                <ChevronRight className={cn("size-4 transition-transform", open === j.id && "rotate-90")} aria-hidden />{j.artifactSlug}
              </button>
            </TableCell>
            <Num>{j.generation}</Num><TableCell><JobBadge state={j.state} /></TableCell>
            <Num>{j.attemptCount}</Num><TableCell className="whitespace-normal text-muted-foreground">{reasonText(j.lastReason)}</TableCell>
          </TableRow>
          {open === j.id && (
            <TableRow className="bg-muted/50 hover:bg-muted/50">
              <TableCell colSpan={5} className="px-6 py-4 whitespace-normal">
                <Facts items={[
                  ["Job", <code key="i">{j.id}</code>], [<Term key="l" id="lease">Lease</Term>, leaseText(j)], ["Failures", j.failures],
                  ["Created", dateTime(j.createdAt)], ["Finished", dateTime(j.finishedAt) ?? "not yet"],
                  ...(j.state === "QUEUED" || j.state === "WAITING_DEPENDENCY" ? [["Next run", dateTime(j.nextRunAt)] as [string, string | null]] : []),
                ]} />
                {onFilter && <Button size="sm" variant="outline" className="mt-3" onClick={() => onFilter(j)}>Show only this job on the timeline</Button>}
              </TableCell>
            </TableRow>
          )}
        </Fragment>
      ))}</TableBody>
    </Table>
  );
}

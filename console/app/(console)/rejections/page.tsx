"use client";

import { Load, PageHeader } from "@/components/console-ui";
import { Term } from "@/components/term";
import { EventList } from "@/components/timeline";
import { useWorkspacePath, WorkspaceGate } from "@/components/workspace";
import type { Page, Summary, TimelineEvent } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";

const REASONS = [
  ["STALE_INPUT", "A source changed after the worker copied it."],
  ["STALE_GENERATION", "A newer build of the same artifact was requested meanwhile."],
  ["LEASE_LOST", "Another worker took the job over, or it had already ended."],
  ["LEASE_EXPIRED", "The worker's lease ran out before it could save."],
  ["INVALID_MANIFEST", "The inputs did not cover exactly the expected sources."],
] as const;

export default function Rejections() {
  return (
    <>
      <PageHeader title="Rejected results">
        Work that finished too late or without the right to publish. Rejections are the write-side protection at work, not failures. The text of a rejected result is never stored.
      </PageHeader>
      <WorkspaceGate><Content /></WorkspaceGate>
    </>
  );
}

function Content() {
  const events = usePoll<Page<TimelineEvent>>(useWorkspacePath("events?limit=200"));
  const total = usePoll<Summary>(useWorkspacePath("metrics/summary")).data?.state.rejectedPublications;
  const rejected = (d: Page<TimelineEvent>) => d.items.filter((e) => e.type === "PUBLICATION_REJECTED");
  return (
    <>
      <Load from={events} isEmpty={(d) => rejected(d).length === 0}
        empty={total ? `The last 200 events contain no rejection. In total, ${total} were recorded in this workspace.` : "No result has been rejected in this workspace. The live demo causes one."}>
        {(d) => (
          <>
            <p className="mb-3 text-sm text-muted-foreground">{rejected(d).length} in the last 200 events{total !== undefined && `, ${total} in total`}. Select one to see its job, generation and trace.</p>
            <EventList events={rejected(d)} />
          </>
        )}
      </Load>
      <h2 className="mt-12 text-xl">What the reasons mean</h2>
      <p className="mt-1 text-sm text-muted-foreground">Checked in one transaction, which also looks at the <Term id="lease">lease</Term>, the <Term id="generation">generation</Term> and every source version.</p>
      <dl className="mt-4 grid gap-x-8 gap-y-2 sm:grid-cols-[max-content_minmax(0,1fr)]">
        {REASONS.map(([code, text]) => <div key={code} className="contents"><dt><code>{code}</code></dt><dd className="mb-2 text-muted-foreground sm:mb-0">{text}</dd></div>)}
      </dl>
    </>
  );
}

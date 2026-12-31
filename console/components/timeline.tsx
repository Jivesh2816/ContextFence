"use client";

import { cn } from "cn";
import { describeEvent } from "@/lib/describe";
import type { Page, TimelineEvent } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";
import { dateTime, Facts, Load } from "./console-ui";
import { MARK } from "./status";
import { useWorkspace } from "./workspace";

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour12: false }) + "." + iso.slice(20, 23);

export function Timeline({ limit = 50, filter = "", workspace }: { limit?: number; filter?: string; workspace?: string }) {
  const selected = useWorkspace()?.id;
  const id = workspace ?? selected;
  const events = usePoll<Page<TimelineEvent>>(id ? `workspaces/${id}/events?limit=${limit}${filter}` : null);
  return (
    <Load from={events} isEmpty={(d) => d.items.length === 0} empty="No events match.">
      {(d) => <EventList events={d.items} />}
    </Load>
  );
}

/** Each line opens to the recorded fields. */
export function EventList({ events }: { events: TimelineEvent[] }) {
  return (
    <ol className="divide-y rounded-lg border bg-card">
      {events.map((event) => {
        const { text, tone } = describeEvent(event);
        return (
          <li key={event.id}>
            <details className="group">
              <summary className="grid list-none grid-cols-[6.75rem_0.5rem_minmax(0,1fr)] items-baseline gap-3 px-3 py-2 text-sm hover:bg-muted">
                <time dateTime={event.createdAt} className="text-muted-foreground tabular-nums">{clock(event.createdAt)}</time>
                <span aria-hidden className={cn("size-2 rounded-full", MARK[tone])} />
                <span>{text}</span>
              </summary>
              <div className="border-t bg-muted/50 px-3 py-3"><EventFacts event={event} /></div>
            </details>
          </li>
        );
      })}
    </ol>
  );
}

function EventFacts({ event }: { event: TimelineEvent }) {
  const { traceId, ...rest } = event.metadata;
  return (
    <Facts items={[
      ["Event", <code key="t">{event.type}</code>], ["Time", dateTime(event.createdAt)],
      ...(event.jobId ? [["Job", <code key="j">{event.jobId}</code>] as [string, React.ReactNode]] : []),
      ...Object.entries(rest).map(([key, value]): [string, React.ReactNode] => [key, <code key={key}>{String(value)}</code>]),
      ["Trace", typeof traceId === "string" ? <TraceLink id={traceId} /> : "none, tracing was off"],
    ]} />
  );
}

export function TraceLink({ id }: { id: string }) {
  return <><a className="link" href={`http://localhost:16686/trace/${id}`} target="_blank" rel="noreferrer"><code>{id}</code></a> <span className="text-muted-foreground">(opens in the local Jaeger, if it runs)</span></>;
}

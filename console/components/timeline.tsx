"use client";

import { describeEvent } from "@/lib/describe";
import type { Page, TimelineEvent } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";
import { useWorkspacePath } from "./shell";

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour12: false }) + "." + iso.slice(20, 23);

export function Timeline({ limit = 50, filter = "" }: { limit?: number; filter?: string }) {
  const { data, error } = usePoll<Page<TimelineEvent>>(useWorkspacePath(`events?limit=${limit}${filter}`));
  if (error) return <p className="notice critical">{error}</p>;
  if (!data) return <p className="muted">Loading events</p>;
  if (data.items.length === 0) return <p className="empty">No events match.</p>;
  return (
    <ol className="timeline">
      {data.items.map((event) => {
        const { text, tone } = describeEvent(event);
        return (
          <li key={event.id}>
            <time dateTime={event.createdAt}>{clock(event.createdAt)}</time>
            <span className={`dot small ${tone}`} aria-hidden />
            <span>{text}</span>
          </li>
        );
      })}
    </ol>
  );
}

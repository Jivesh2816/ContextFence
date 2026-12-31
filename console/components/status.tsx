import { cn } from "cn";
import type { Tone } from "@/lib/describe";
import type { Freshness, JobState } from "@/lib/types";

export const FRESHNESS: Record<Freshness, { label: string; icon: string; tone: Tone }> = {
  FRESH: { label: "Fresh", icon: "✓", tone: "good" },
  STALE: { label: "Stale", icon: "!", tone: "warning" },
  MISSING: { label: "Missing", icon: "–", tone: "neutral" },
  UNAVAILABLE: { label: "Unavailable", icon: "×", tone: "critical" },
};

const JOBS: Record<JobState, { label: string; icon: string; tone: Tone }> = {
  QUEUED: { label: "Queued", icon: "…", tone: "neutral" },
  RUNNING: { label: "Running", icon: "▸", tone: "neutral" },
  WAITING_DEPENDENCY: { label: "Waiting for input", icon: "…", tone: "neutral" },
  SUCCEEDED: { label: "Published", icon: "✓", tone: "good" },
  SUPERSEDED: { label: "Superseded", icon: "!", tone: "warning" },
  DEAD_LETTER: { label: "Given up", icon: "×", tone: "critical" },
};

const TONE: Record<Tone, string> = {
  good: "bg-good-soft text-good", warning: "bg-warning-soft text-warning", critical: "bg-critical-soft text-critical", neutral: "bg-neutral-soft text-neutral",
};
export const MARK: Record<Tone, string> = { good: "bg-good-mark", warning: "bg-warning-mark", critical: "bg-critical-mark", neutral: "bg-neutral-mark" };

export function StatusBadge({ label, icon, tone }: { label: string; icon: string; tone: Tone }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap", TONE[tone])}>
      <span aria-hidden>{icon}</span>{label}
    </span>
  );
}

export function FreshnessBadge({ status, rebuilding }: { status: Freshness; rebuilding?: boolean }) {
  return <span className="inline-flex flex-wrap items-center gap-x-2"><StatusBadge {...FRESHNESS[status]} />{rebuilding && <span className="text-sm text-muted-foreground">rebuilding</span>}</span>;
}

export function JobBadge({ state }: { state: JobState }) {
  return <StatusBadge {...JOBS[state]} />;
}

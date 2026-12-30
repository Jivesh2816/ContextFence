import type { Freshness, JobState } from "@/lib/types";
import type { Tone } from "@/lib/describe";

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

export function Badge({ label, icon, tone }: { label: string; icon: string; tone: Tone }) {
  return <span className="badge"><span className={`dot ${tone}`} aria-hidden>{icon}</span>{label}</span>;
}

export function FreshnessBadge({ status, rebuilding }: { status: Freshness; rebuilding?: boolean }) {
  return <><Badge {...FRESHNESS[status]} />{rebuilding && <span className="muted"> rebuilding</span>}</>;
}

export function JobBadge({ state }: { state: JobState }) {
  return <Badge {...JOBS[state]} />;
}

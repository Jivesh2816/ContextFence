import type { TimelineEvent } from "./types";

export type Tone = "good" | "warning" | "critical" | "neutral";

const REASONS: Record<string, string> = {
  STALE_INPUT: "a source changed after its inputs were pinned",
  STALE_GENERATION: "a newer build was already requested",
  LEASE_LOST: "another worker had taken over the job",
  LEASE_EXPIRED: "its lease had expired",
  INVALID_MANIFEST: "its lineage was incomplete",
  SOURCE_VERSION_CHANGED: "a source has a newer version",
  MANIFEST_INCOMPLETE: "its lineage is incomplete",
  REVISION_REPLACED: "the revision was replaced",
};

export function reasonText(reason: unknown): string {
  return typeof reason === "string" ? (REASONS[reason] ?? reason.toLowerCase().replaceAll("_", " ")) : "";
}

/** Plain-language line for the timeline. Unknown types stay visible under their raw name. */
export function describeEvent({ type, subject, metadata: m }: TimelineEvent): { text: string; tone: Tone } {
  const name = subject ?? "workspace";
  switch (type) {
    case "SOURCE_CREATED": return { text: `Source ${name} created at v1`, tone: "neutral" };
    case "SOURCE_UPDATED": return { text: `Source ${name} moved from v${m.previousVersion} to v${m.version}`, tone: "neutral" };
    case "ARTIFACT_REGISTERED": return { text: `Artifact ${name} registered, depends on ${m.sources} source(s)`, tone: "neutral" };
    case "EVENT_DISPATCHED": return { text: `Change of ${name} to v${m.version} scheduled ${m.affectedArtifacts} rebuild(s)`, tone: "neutral" };
    case "REBUILD_REQUESTED": return { text: `Rebuild of ${name} requested`, tone: "neutral" };
    case "REVISION_PUBLISHED": return { text: `${name} published generation ${m.generation}`, tone: "good" };
    case "PUBLICATION_REJECTED": return { text: `Late result for ${name} rejected: ${reasonText(m.reason)}`, tone: "critical" };
    case "READ_BLOCKED": return { text: `Read of ${name} blocked: ${reasonText(m.reason)}`, tone: "warning" };
    case "CONTEXT_READ": return { text: `Agent read ${name}, holds revision ${String(m.revisionId).slice(0, 8)}`, tone: "neutral" };
    case "CONTEXT_REVALIDATED": return m.status === "VALID"
      ? { text: `Agent context still current (${m.checked} revision(s))`, tone: "good" }
      : { text: `Agent context rejected: ${reasonText(m.reason)}. Its prepared answer must be discarded`, tone: "warning" };
    case "JOB_RECLAIMED": return { text: `Job for ${name} taken over from a silent worker`, tone: "warning" };
    case "JOB_RETRY_SCHEDULED": return { text: `Build of ${name} failed, retrying in ${m.delayMs} ms`, tone: "warning" };
    case "JOB_DEAD_LETTERED": return { text: `Build of ${name} given up: ${reasonText(m.reason)}`, tone: "critical" };
    default: return { text: `${type} ${name}`, tone: "neutral" };
  }
}

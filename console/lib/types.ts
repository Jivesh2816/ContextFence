export type Freshness = "FRESH" | "STALE" | "MISSING" | "UNAVAILABLE";
export type JobState = "QUEUED" | "RUNNING" | "WAITING_DEPENDENCY" | "SUCCEEDED" | "SUPERSEDED" | "DEAD_LETTER";

export interface Page<T> { items: T[]; nextCursor: string | null }
export interface Workspace { id: string; slug: string }
export interface SourceNode { id: string; slug: string; currentVersion: number }
export interface ArtifactSummary {
  id: string; slug: string; recipeType: string; status: Freshness; rebuilding: boolean;
  activeRevisionId: string | null; generation: number | null; desiredGeneration: number; publishedAt: string | null;
}
export interface Edge { from: string; to: string; kind: "SOURCE" | "ARTIFACT"; outdated: boolean }
export interface Graph { sources: SourceNode[]; artifacts: ArtifactSummary[]; edges: Edge[] }

export interface ArtifactRead {
  artifactId: string; status: Freshness; revisionId?: string; generation?: number; rebuilding?: boolean;
  reason?: string; payload?: { text: string }; validatedAt?: string;
  sourceVersions?: { sourceId: string; slug: string; version: number }[];
  mismatches?: { sourceId: string; slug: string; pinned: number | null; current: number }[];
}
export interface Lineage {
  artifactId: string; status: Freshness; revisionId?: string; generation?: number;
  directSources: { sourceId: string; slug: string; version: number }[];
  directArtifacts: { artifactId: string; slug: string; revisionId: string; generation: number }[];
  manifest: { sourceId: string; slug: string; pinned: number | null; current: number; matches: boolean }[];
}
export interface Job {
  id: string; artifactId: string; artifactSlug: string; generation: number; state: JobState; attemptCount: number;
  failures: number; lastReason: string | null; leaseExpiresAt: string | null; nextRunAt: string | null; createdAt: string;
  finishedAt: string | null;
}
export interface TimelineEvent {
  id: string; seq: number; type: string; subject: string | null; sourceId: string | null; artifactId: string | null;
  jobId: string | null; metadata: Record<string, unknown>; createdAt: string;
}
export interface Summary {
  state: {
    sources: number; fresh: number; stale: number; missing: number; queuedJobs: number; runningJobs: number;
    waitingJobs: number; deadLetterJobs: number; undispatchedEvents: number; oldestPendingMs: number | null;
    publishedRevisions: number; rejectedPublications: number;
  };
  thisProcess: {
    readsByStatus: Record<string, number>; cacheByResult: Record<string, number>;
    readP50Ms: number | null; readP95Ms: number | null;
  };
}

import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";

const directory = process.env.CONTEXTFENCE_RESULTS_DIR ?? path.join(process.cwd(), "..", "benchmarks", "results");

export interface StrategyResult {
  id: "ttl" | "global" | "selective"; label: string; reads: number; returned: number; eligible: number; obsolete: number;
  obsoleteRate: number | null; excludedOverlapping: number; blockedStale: number; missing: number; unavailable: number;
  currentAvailability: number; currentAvailabilityRange: [number, number];
  executionsPerUpdate: number; executionsPerUpdateRange: [number, number]; affectedPerUpdate: number;
  recoveryP50Ms: number | null; recoveryP95Ms: number | null; recoverySamples: number;
}
export interface BenchmarkSummary {
  generatedAt: string;
  profile: {
    name: string; sources: number; artifacts: number; updates: number; update_interval_s: number; readers: number;
    processing_ms: number; executor_threads: number; ttl_s: number; repetitions: number; seed: number;
  };
  environment: { cpu: string; hostLogicalCpus: number; hostOs: string; dockerCpus: number; dockerMemoryGiB: number; commit: string };
  strategies: StrategyResult[];
  guardedReadLatency: { mode: "warm" | "cold" | "redisDown"; samples: number; p50Ms: number; p95Ms: number; p99Ms: number }[];
}

export interface AgentRow {
  scenario: string; strategy: "read_only" | "read_and_revalidate"; runs: number; answered: number; obsoleteAnswers: number;
  discardedAnswers: number; abstained: number; checkP50Ms: number | null; checkP95Ms: number | null;
}
export interface AgentSummary { environment: { commit: string }; results: AgentRow[] }

/** Reads a generated result file. A missing file is a normal state; nothing is ever filled in. */
export async function readResult<T>(...segments: string[]): Promise<T | null> {
  try {
    return JSON.parse(await readFile(/* turbopackIgnore: true */ path.join(directory, ...segments), "utf8")) as T;
  } catch {
    return null;
  }
}

import type { AgentRow, AgentSummary, BenchmarkSummary, StrategyResult } from "./results";

/** The few measured numbers that plain-language pages quote. All of them come from the result files. */
export interface GraphFindings { obsoleteBefore: number; obsoleteAfter: number; current: number; blocked: number; affected: number; artifacts: number; runs: number; runsGlobal: number }
export interface AgentFindings { trusting: AgentCount; checking: AgentCount; during: AgentCount; after: AgentCount }
export interface AgentCount { obsolete: number; runs: number }

export function graphFindings(result: BenchmarkSummary | null): GraphFindings | null {
  const by = (id: StrategyResult["id"]) => result?.strategies.find((s) => s.id === id);
  const [ttl, global, selective] = [by("ttl"), by("global"), by("selective")];
  if (!result || !ttl || !global || !selective || ttl.obsoleteRate === null || selective.obsoleteRate === null) return null;
  return {
    obsoleteBefore: ttl.obsoleteRate, obsoleteAfter: selective.obsoleteRate, current: selective.currentAvailability,
    blocked: selective.blockedStale / selective.reads, affected: selective.affectedPerUpdate, artifacts: result.profile.artifacts,
    runs: selective.executionsPerUpdate, runsGlobal: global.executionsPerUpdate,
  };
}

/** Changes that happened between reading and checking are covered. The two others are the remaining race. */
export function agentFindings(summary: AgentSummary | null): AgentFindings | null {
  if (!summary) return null;
  const count = (strategy: AgentRow["strategy"], ...scenarios: string[]): AgentCount => summary.results
    .filter((r) => r.strategy === strategy && scenarios.includes(r.scenario))
    .reduce((sum, r) => ({ obsolete: sum.obsolete + r.obsoleteAnswers, runs: sum.runs + r.runs }), { obsolete: 0, runs: 0 });
  const covered = ["update_before_check", "one_of_two_changes"];
  const found = {
    trusting: count("read_only", ...covered), checking: count("read_and_revalidate", ...covered),
    during: count("read_and_revalidate", "overlapping_update"), after: count("read_and_revalidate", "update_after_check"),
  };
  return Object.values(found).every((c) => c.runs > 0) ? found : null;
}

export const percent = (v: number, digits = 1) => `${(v * 100).toFixed(digits)}%`;
export const outOf = ({ obsolete, runs }: AgentCount) => `${obsolete} of ${runs}`;

import type { TimelineEvent } from "./types";

/** One prepared answer: the contexts read for it and the check that decided about it. */
export interface Round {
  id: string;
  at: string;
  contexts: { name: string; revisionId: string }[];
  blocked: number;
  verdict: "VALID" | "STALE" | "UNRECORDED";
  reason?: string;
}
export interface AgentSession { id: string; rounds: Round[] }

/**
 * Rebuilds agent sessions from what the API itself observed. It never sees prepared answers, so a round without
 * a check stays UNRECORDED: the agent may be working, may have abstained, or the database could not be reached.
 */
export function agentSessions(events: TimelineEvent[]): AgentSession[] {
  const sessions = new Map<string, AgentSession>();
  const open = new Map<string, Round>();
  for (const event of [...events].sort((a, b) => a.seq - b.seq)) {
    const id = event.metadata.agentRun;
    if (typeof id !== "string") continue;
    const session = sessions.get(id) ?? { id, rounds: [] };
    // Re-inserting keeps the most recently active session last.
    sessions.delete(id);
    sessions.set(id, session);
    let round = open.get(id);
    // Reading something it already holds means that the agent started over without a recorded check.
    const again = event.type === "CONTEXT_READ" && round?.contexts.some((c) => c.name === (event.subject ?? "artifact"));
    if (!round || again) {
      round = { id: event.id, at: event.createdAt, contexts: [], blocked: 0, verdict: "UNRECORDED" };
      open.set(id, round);
      session.rounds.push(round);
    }
    if (event.type === "READ_BLOCKED") {
      // The agent starts over after a blocked read, so contexts read before it were not used.
      round.contexts = [];
      round.blocked += 1;
    } else if (event.type === "CONTEXT_READ") {
      const context = { name: event.subject ?? "artifact", revisionId: String(event.metadata.revisionId) };
      round.contexts = [...round.contexts, context];
    } else if (event.type === "CONTEXT_REVALIDATED") {
      round.verdict = event.metadata.status === "VALID" ? "VALID" : "STALE";
      round.reason = event.metadata.reason as string | undefined;
      open.delete(id);
    }
  }
  return [...sessions.values()].reverse();
}

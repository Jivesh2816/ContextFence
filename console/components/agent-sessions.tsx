"use client";

import { agentSessions, type Round } from "@/lib/agent-sessions";
import { reasonText } from "@/lib/describe";
import type { Page, TimelineEvent } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";
import { useWorkspacePath } from "./shell";
import { Badge } from "./status";

const VERDICTS = {
  VALID: { label: "Valid when checked", icon: "✓", tone: "good" },
  STALE: { label: "Rejected, answer must be discarded", icon: "!", tone: "warning" },
  UNRECORDED: { label: "No check recorded", icon: "–", tone: "neutral" },
} as const;

const contextText = (round: Round) =>
  round.contexts.map((c) => `${c.name} @ ${c.revisionId.slice(0, 8)}`).join(", ") || "none";

export function AgentSessions() {
  const { data } = usePoll<Page<TimelineEvent>>(useWorkspacePath("events?limit=200"));
  if (!data) return null;
  const sessions = agentSessions(data.items);
  if (sessions.length === 0) {
    return <p className="empty">No agent has read context here. Run <code>./scripts/run-agent-demo.sh</code> to see one.</p>;
  }
  return (
    <>
      {sessions.slice(0, 5).map((session) => (
        <div className="scroll" key={session.id}>
          <table>
            <caption>Session {session.id.slice(0, 8)}</caption>
            <thead><tr><th className="num">Answer</th><th>Revisions it used</th><th className="num">Blocked reads</th><th>Check</th><th>Reason</th></tr></thead>
            <tbody>{session.rounds.map((round, i) => (
              <tr key={round.id}>
                <td className="num">{i + 1}</td><td>{contextText(round)}</td><td className="num">{round.blocked}</td>
                <td><Badge {...VERDICTS[round.verdict]} /></td><td className="muted">{reasonText(round.reason)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ))}
      <p className="muted">
        Built from what the API observed in the last 200 events. The API never sees an answer. A missing check means that the
        agent is still working, gave up, or could not reach the database.
      </p>
    </>
  );
}

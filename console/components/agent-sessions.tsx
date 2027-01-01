"use client";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { agentSessions, type Round } from "@/lib/agent-sessions";
import { reasonText } from "@/lib/describe";
import type { Page, TimelineEvent } from "@/lib/types";
import { usePoll } from "@/lib/use-poll";
import { Load, Num, NumHead } from "./console-ui";
import { StatusBadge } from "./status";
import { useWorkspacePath } from "./workspace";

const VERDICTS = {
  VALID: { label: "Valid when checked", icon: "✓", tone: "good" },
  STALE: { label: "Rejected, answer must be discarded", icon: "!", tone: "warning" },
  UNRECORDED: { label: "No check recorded", icon: "–", tone: "neutral" },
} as const;

const contextText = (round: Round) =>
  round.contexts.map((c) => `${c.name} @ ${c.revisionId.slice(0, 8)}`).join(", ") || "none";

export function AgentSessions() {
  const events = usePoll<Page<TimelineEvent>>(useWorkspacePath("events?limit=200"));
  return (
    <Load from={events} isEmpty={(d) => agentSessions(d.items).length === 0}
      empty={<>No agent has read context here. The last step of the live demo adds one, and so does <code>./scripts/run-agent-demo.sh</code>.</>}>
      {(d) => agentSessions(d.items).slice(0, 5).map((session) => (
        <section key={session.id} className="mb-8">
          <h3 className="mb-2">Agent <code>{session.id.slice(0, 24)}</code></h3>
          <Table>
            <TableHeader><TableRow><TableHead>Answer</TableHead><TableHead>Revisions it used</TableHead><NumHead>Blocked reads</NumHead><TableHead>Check</TableHead><TableHead>Reason</TableHead></TableRow></TableHeader>
            <TableBody>{session.rounds.map((round, i) => (
              <TableRow key={round.id}>
                <TableCell>{i + 1}</TableCell><TableCell>{contextText(round)}</TableCell><Num>{round.blocked}</Num>
                <TableCell><StatusBadge {...VERDICTS[round.verdict]} /></TableCell><TableCell className="text-muted-foreground">{reasonText(round.reason)}</TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        </section>
      ))}
    </Load>
  );
}

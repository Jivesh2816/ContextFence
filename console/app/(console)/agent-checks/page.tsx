import type { Metadata } from "next";
import { AgentSessions } from "@/components/agent-sessions";
import { PageHeader } from "@/components/console-ui";
import { Notice } from "@/components/notice";
import { Term } from "@/components/term";
import { WorkspaceGate } from "@/components/workspace";

export const metadata: Metadata = { title: "Agent checks" };

export default function AgentChecks() {
  return (
    <>
      <PageHeader title="Agent checks">
        An agent keeps the ID of every <Term id="revision">revision</Term> it reads. Before it answers, <Term id="revalidation">revalidation</Term> checks exactly those revisions together.
      </PageHeader>
      <WorkspaceGate>
        <AgentSessions />
        <Notice tone="neutral" title="What this page cannot know">
          <p>
            It is built from what the API observed in the last 200 events. The API never sees an answer. A missing check means that the agent is still
            working, gave up, or could not reach the database. A valid check describes one moment: a source can still change before the answer is sent.
          </p>
        </Notice>
      </WorkspaceGate>
    </>
  );
}

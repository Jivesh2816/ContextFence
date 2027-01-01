import type { Metadata } from "next";
import { ArtifactTable } from "@/components/artifact-table";
import { PageHeader } from "@/components/console-ui";
import { Term } from "@/components/term";
import { WorkspaceGate } from "@/components/workspace";

export const metadata: Metadata = { title: "Artifacts" };

export default function Artifacts() {
  return (
    <>
      <PageHeader title="Artifacts">
        Every saved piece in this workspace. Each rebuild publishes a new <Term id="revision">revision</Term>. When the requested{" "}
        <Term id="generation">generation</Term> is ahead of the published one, a build is under way or was refused.
      </PageHeader>
      <WorkspaceGate><ArtifactTable detailed /></WorkspaceGate>
    </>
  );
}

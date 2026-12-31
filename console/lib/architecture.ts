import type { Rect } from "./diagram";

export type PartId = "app" | "agent" | "mcp" | "sdk" | "api" | "postgres" | "redis" | "worker" | "processor" | "console" | "otel";
export interface Part { id: PartId; name: string; role: string; text: string; detail: string; files: string[]; wide: Rect; tall: Rect }

const wide = (x: number, y: number): Rect => ({ x, y, w: 156, h: 66 });
const tall = (x: number, y: number): Rect => ({ x, y, w: 168, h: 66 });
const J = "backend/src/main/java/dev/contextfence";

export const PARTS: Part[] = [
  { id: "agent", name: "AI agent", role: "Asks and answers", wide: wide(4, 40), tall: tall(4, 4), files: ["examples/agent.py", "examples/agent_demo.py"],
    text: "Reads context, prepares an answer and checks the context again right before it replies.",
    detail: "The example agent is deterministic and calls no model. It keeps the revision ID of everything it read and discards its draft when the check fails." },
  { id: "app", name: "Application", role: "Uses the client", wide: wide(4, 170), tall: tall(196, 4), files: ["sdk/python/src/contextfence/models.py"],
    text: "Any program that wants to reuse saved answers without reusing outdated ones.",
    detail: "The client returns different types for fresh, stale, missing and unavailable results. Only the fresh type has text, so outdated text cannot be used by accident." },
  { id: "mcp", name: "MCP server", role: "Tools for agents", wide: wide(212, 40), tall: tall(4, 104), files: ["integrations/mcp/src/contextfence_mcp/server.py", "integrations/mcp/src/contextfence_mcp/schemas.py"],
    text: "Offers four read-only tools to AI agents over the Model Context Protocol.",
    detail: "It translates tool calls into HTTP calls and holds no rules of its own. No tool accepts a token or a workspace, so a model can neither see nor change them." },
  { id: "sdk", name: "Python client", role: "Typed results", wide: wide(212, 170), tall: tall(196, 104), files: ["sdk/python/src/contextfence/client.py"],
    text: "Turns HTTP answers into types that are hard to misuse.",
    detail: "The MCP server uses the same client." },
  { id: "console", name: "This site", role: "Read-only views", wide: wide(212, 300), tall: tall(4, 304), files: ["console/lib/proxy.ts", "console/app/api/cf/[...path]/route.ts"],
    text: "Shows what the API reports. The browser never receives a token.",
    detail: "Its server forwards a fixed list of read-only routes. The demo buttons are a separate route that works only when switched on and only from the same computer." },
  { id: "api", name: "API", role: "Guarded reads", wide: wide(424, 170), tall: tall(100, 204), files: [`${J}/artifact/GuardedReadService.java`, `${J}/context/ContextRevalidation.java`, `${J}/web/TokenAuthFilter.java`],
    text: "Answers reads, accepts source changes and checks what agents hold.",
    detail: "Every read ends with one SQL statement that compares the revision's complete list of source versions with the current ones. One statement sees one moment, so the answer cannot mix two." },
  { id: "postgres", name: "PostgreSQL", role: "Decides", wide: wide(640, 100), tall: tall(4, 404), files: ["backend/src/main/resources/db/migration/V1__core_schema.sql"],
    text: "Stores sources, revisions, lineage, jobs and events. The only authority on what is current.",
    detail: "If it cannot be reached, reads answer “unavailable”, even when Redis still has the text. Without the authority there is no proof." },
  { id: "redis", name: "Redis", role: "Remembers bytes", wide: wide(640, 240), tall: tall(196, 404), files: [`${J}/cache/RedisPayloadCache.java`],
    text: "Keeps copies of revision texts so that they need not be loaded from the database.",
    detail: "It is asked only “what are the bytes of revision R?”, and those never change. Losing it makes reads slower, not wrong." },
  { id: "worker", name: "Worker", role: "Dispatches and builds", wide: wide(848, 170), tall: tall(100, 504), files: [`${J}/queue/OutboxDispatcher.java`, `${J}/queue/JobQueue.java`, `${J}/queue/BuildExecutor.java`, `${J}/artifact/PublicationService.java`],
    text: "Turns source changes into jobs, takes jobs from the queue and asks to publish the results.",
    detail: "The queue is a PostgreSQL table. A worker copies its inputs in one snapshot, computes without holding locks and publishes in a short transaction that checks everything again." },
  { id: "processor", name: "Processor", role: "Makes the text", wide: wide(848, 300), tall: tall(4, 604), files: [`${J}/processor/DeterministicProcessors.java`],
    text: "Produces an artifact's text from its inputs.",
    detail: "The included ones extract a field, fill a template or shorten a text. They stand in for calls to an AI model, which this project does not make." },
  { id: "otel", name: "OpenTelemetry", role: "Optional traces", wide: wide(424, 300), tall: tall(196, 604), files: [`${J}/observability/Tracing.java`, "integrations/mcp/src/contextfence_mcp/telemetry.py", "compose.observability.yaml"],
    text: "Records timed steps of requests and jobs when a collector address is configured.",
    detail: "Spans carry IDs, versions and outcomes, never content. They never decide anything, and are dropped when the collector is away." },
];

export const LINKS: [PartId, PartId][] = [
  ["agent", "mcp"], ["app", "sdk"], ["mcp", "sdk"], ["sdk", "api"], ["console", "api"], ["api", "postgres"], ["api", "redis"],
  ["worker", "postgres"], ["worker", "redis"], ["worker", "processor"], ["api", "otel"],
];

/** Every other repository file the Learn page links to. A test checks that all of them exist. */
export const FILES = {
  sourceService: `${J}/source/SourceService.java`, dispatcher: `${J}/queue/OutboxDispatcher.java`, closure: `${J}/graph/DependencyClosure.java`,
  jobQueue: `${J}/queue/JobQueue.java`, heartbeat: `${J}/queue/LeaseHeartbeat.java`, capture: `${J}/artifact/InputCapture.java`,
  publication: `${J}/artifact/PublicationService.java`, guardedRead: `${J}/artifact/GuardedReadService.java`, revalidation: `${J}/context/ContextRevalidation.java`,
  contextApi: `${J}/context/ContextController.java`, tracing: `${J}/observability/Tracing.java`, traceMigration: "backend/src/main/resources/db/migration/V2__trace_origin.sql",
  schema: "backend/src/main/resources/db/migration/V1__core_schema.sql", cache: `${J}/cache/RedisPayloadCache.java`, mcp: "integrations/mcp/src/contextfence_mcp/server.py",
  traceEvidence: "docs/evidence/agent-trace.txt", fenceTests: "backend/src/test/java/dev/contextfence/queue/PublicationFenceIT.java",
  raceTests: "backend/src/test/java/dev/contextfence/artifact/GuardedReadRaceIT.java", concepts: "docs/CONCEPTS.md", design: "DESIGN.md",
} as const;

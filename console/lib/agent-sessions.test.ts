import { expect, it } from "vitest";
import { agentSessions } from "./agent-sessions";
import type { TimelineEvent } from "./types";

const event = (seq: number, type: string, metadata = {}, agentRun: string | undefined = "run"): TimelineEvent => ({
  id: `e${seq}`, seq, type, subject: "hours", sourceId: null, artifactId: null, jobId: null,
  metadata: { agentRun, ...metadata }, createdAt: "",
});

it("separates the rejected round from the one that replaced it", () => {
  const [session] = agentSessions([
    // Newest first, the way the API returns them.
    event(5, "CONTEXT_REVALIDATED", { status: "VALID", checked: 1 }),
    event(4, "CONTEXT_READ", { revisionId: "r2" }),
    event(3, "READ_BLOCKED", { reason: "SOURCE_VERSION_CHANGED" }),
    event(2, "CONTEXT_REVALIDATED", { status: "STALE", reason: "SOURCE_VERSION_CHANGED" }),
    event(1, "CONTEXT_READ", { revisionId: "r1" }),
  ]);
  expect(session?.rounds.map((r) => [r.verdict, r.contexts[0]?.revisionId, r.blocked])).toEqual([
    ["STALE", "r1", 0],
    ["VALID", "r2", 1],
  ]);
});

it("does not guess the outcome of a round without a recorded check", () => {
  const [session] = agentSessions([event(1, "CONTEXT_READ", { revisionId: "r1" })]);
  expect(session?.rounds[0]?.verdict).toBe("UNRECORDED");
});

it("ignores events that no agent caused and lists the latest session first", () => {
  const read = { revisionId: "r" };
  const other = { ...event(1, "READ_BLOCKED"), metadata: {} };
  expect(agentSessions([other, event(2, "CONTEXT_READ", read, "a"), event(3, "CONTEXT_READ", read, "b"),
    event(4, "CONTEXT_READ", read, "a")]).map((s) => s.id)).toEqual(["a", "b"]);
});

it("keeps an unchecked round apart when the agent starts over", () => {
  const read = { revisionId: "r1" };
  const [session] = agentSessions([event(1, "CONTEXT_READ", read), event(2, "CONTEXT_READ", read),
    event(3, "CONTEXT_REVALIDATED", { status: "VALID", checked: 1 })]);
  expect(session?.rounds.map((r) => r.verdict)).toEqual(["UNRECORDED", "VALID"]);
});

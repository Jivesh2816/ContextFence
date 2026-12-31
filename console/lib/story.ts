import { closingTime, type StepResult } from "./live-demo";
import type { Freshness } from "./types";

export type NodeState = "current" | "blocked" | "rebuilt" | "missing" | "unknown";
export interface StoryNode { state: NodeState; text: string }
export type EdgeId = "policy-hours" | "hours-summary" | "summary-answer" | "answer-app" | "policy-worker" | "worker-hours" | "store-answer";

/** Everything the walkthrough diagram shows. The illustration writes it by hand, the live mode fills it from backend answers. */
export interface Scene {
  policy: { version: number | null; text: string; changed: boolean };
  hours: StoryNode; summary: StoryNode; answer: StoryNode; storeAnswer: StoryNode;
  worker: { state: "idle" | "holding" | "refused" | "done"; text: string };
  app: { state: "idle" | "answered" | "blocked" | "dropped"; text: string };
  /** Closed means that the fence is holding back the answer. */
  fence: "open" | "closed";
  /** What moves when this scene appears. */
  active: EdgeId[];
}

export interface StoryStep {
  id: string; short: string; title: string; happens: string; why: string;
  without: string; withFence: string; scene: Scene;
}

const node = (state: NodeState, text: string): StoryNode => ({ state, text });
const OLD = "Closes 8 PM";
const NEW = "Closes 9 PM";
const WITHHELD = "Text withheld";
const store = node("current", "Returns: 30 days");
const fresh = { hours: node("current", OLD), summary: node("current", OLD), answer: node("current", OLD), storeAnswer: store };
const blocked = { hours: node("blocked", WITHHELD), summary: node("blocked", WITHHELD), answer: node("blocked", WITHHELD), storeAnswer: store };
const rebuilt = { hours: node("rebuilt", NEW), summary: node("rebuilt", NEW), answer: node("rebuilt", NEW), storeAnswer: store };
const before = { version: 1, text: OLD, changed: false };
const after = { version: 2, text: NEW, changed: true };

/** The story for visitors without technical knowledge. Same order as the live actions. */
export const STORY: StoryStep[] = [
  {
    id: "seed", short: "Read", title: "An AI app reads the clinic's policy",
    happens: "The clinic's policy says it closes at 8 PM. From it, the system has prepared three saved pieces: the opening hours, a summary and a ready answer. The app asks for the answer and gets it.",
    why: "AI apps rarely read the original document each time. They reuse saved pieces, because preparing them is slow and costs money.",
    without: "The app gets the saved answer. Nobody recorded what it was made from.",
    withFence: "The app gets the saved answer, and the system knows it came from version 1 of the policy.",
    scene: { ...fresh, policy: before, worker: { state: "idle", text: "No job" }, app: { state: "answered", text: OLD }, fence: "open", active: ["policy-hours", "hours-summary", "summary-answer", "answer-app"] },
  },
  {
    id: "hold", short: "Start work", title: "A background worker starts processing",
    happens: "A worker is a program that prepares saved pieces in the background. This one picks up the policy, still version 1, and starts working. It is slow and will take a while.",
    why: "While it works, the worker looks at its own copy. It will not notice if the original changes.",
    without: "The worker will save whatever it produces, whenever it finishes.",
    withFence: "The worker's job is marked: it is working from version 1.",
    scene: { ...fresh, policy: before, worker: { state: "holding", text: "Copy says 8 PM" }, app: { state: "answered", text: OLD }, fence: "open", active: ["policy-worker"] },
  },
  {
    id: "update", short: "Change", title: "The clinic changes its closing time",
    happens: "The clinic will now close at 9 PM. Somebody updates the policy, which becomes version 2. The three saved pieces and the worker's copy still say 8 PM.",
    why: "This is the moment when AI apps go wrong. The document is right, but everything made from it is old.",
    without: "Nothing happens. The saved answer keeps saying 8 PM and still looks perfectly normal.",
    withFence: "The saved pieces are out of date from the moment the change is saved.",
    scene: {
      ...fresh, policy: after, worker: { state: "holding", text: "Copy says 8 PM" }, app: { state: "idle", text: "Not asked yet" }, fence: "closed",
      hours: node("blocked", OLD), summary: node("blocked", OLD), answer: node("blocked", OLD), active: [],
    },
  },
  {
    id: "read", short: "Block", title: "The outdated answer is blocked",
    happens: "Someone asks the app for the closing time. ContextFence compares versions: the answer was made from version 1, the policy is at version 2. It returns “out of date” instead of the text.",
    why: "“I don't know yet” is better than a confident wrong answer. The app can wait, or say that it is updating.",
    without: "The visitor hears “8 PM”.",
    withFence: "The visitor hears that the answer is being updated. The old text never leaves the system.",
    scene: { ...blocked, policy: after, worker: { state: "holding", text: "Copy says 8 PM" }, app: { state: "blocked", text: "No answer yet" }, fence: "closed", active: ["answer-app"] },
  },
  {
    id: "release", short: "Reject", title: "The slow worker finishes too late",
    happens: "The worker is done and tries to save “closes at 8 PM”. ContextFence checks which version it used. It was version 1, so the result is refused.",
    why: "Clearing old answers is not enough. A late worker can put an old answer back after it was cleared.",
    without: "The late result is saved and replaces whatever is there, even a newer answer.",
    withFence: "The late result is thrown away and the refusal is recorded.",
    scene: { ...blocked, policy: after, worker: { state: "refused", text: "8 PM refused" }, app: { state: "blocked", text: "No answer yet" }, fence: "closed", active: ["worker-hours"] },
  },
  {
    id: "resume", short: "Rebuild", title: "Only the affected pieces are rebuilt",
    happens: "ContextFence knows which pieces came from the clinic's policy: the hours, the summary and the answer. It rebuilds those three. The store's answer has nothing to do with the clinic and stays as it is.",
    why: "Every rebuild can mean a paid AI call. Doing only the necessary ones saves time and money, as long as few pieces depend on each document.",
    without: "Either everything is rebuilt, or you wait until the saved copies expire.",
    withFence: "Three pieces are rebuilt, one is left alone, and the answer is available again.",
    scene: { ...rebuilt, policy: after, worker: { state: "done", text: "Built from version 2" }, app: { state: "idle", text: "Not asked yet" }, fence: "open", active: ["policy-worker", "worker-hours", "hours-summary", "summary-answer"] },
  },
  {
    id: "recheck", short: "Recheck", title: "The AI app checks before it answers",
    happens: "At the start, the app read “8 PM” and began to write a reply. Before sending, it asks: is the exact text I used still current? It is not. The app drops its draft, reads again, checks again, and answers “9 PM”.",
    why: "Reading and replying are two different moments, and things change in between. The last check comes as close to the reply as possible.",
    without: "The app sends the reply it had prepared: “8 PM”.",
    withFence: "The app replies “9 PM”. One gap remains: a change after the last check, but before the reply arrives, still goes unnoticed.",
    scene: { ...rebuilt, policy: after, worker: { state: "done", text: "Built from version 2" }, app: { state: "answered", text: NEW }, fence: "open", active: ["answer-app"] },
  },
];

const LIVE_STATE: Record<Freshness, NodeState> = { FRESH: "current", STALE: "blocked", MISSING: "missing", UNAVAILABLE: "unknown" };

/**
 * The same picture, filled only from what the backend answered in the steps done so far. The operator list gives a
 * state but never a text, so a text appears only where a read actually returned one.
 */
export function liveScene(results: StepResult[]): Scene {
  const last = results.at(-1);
  const reads = results.flatMap(({ outcome: o }) => (o.action === "seed" || o.action === "read" || o.action === "resume" || o.action === "recheck" ? [o.read] : []));
  const update = results.find((r) => r.outcome.action === "update")?.outcome;
  const version = update?.action === "update" ? update.to : (reads[0]?.sourceVersions?.find((v) => v.slug === "clinic-policy")?.version ?? null);
  const seen = reads.at(-1);
  const time = closingTime(seen?.text);
  const piece = (slug: string): StoryNode => {
    const found = last?.artifacts.find((a) => a.slug === slug);
    if (!found) return node("unknown", "Not created yet");
    const state = LIVE_STATE[found.status];
    const isRebuilt = state === "current" && (found.generation ?? 0) > 1;
    const text = state === "blocked" ? WITHHELD : slug === "clinic-answer" && state === "current" && time ? `Closes ${time}` : found.generation ? `Build ${found.generation}` : "Not built yet";
    return node(isRebuilt ? "rebuilt" : state, text);
  };
  const answer = piece("clinic-answer");
  const o = last?.outcome;
  const held = results.some((r) => r.outcome.action === "hold");
  const released = results.find((r) => r.outcome.action === "release")?.outcome;
  const worker: Scene["worker"] = o?.action === "resume" || o?.action === "recheck" ? { state: "done", text: "Rebuild finished" }
    : released?.action === "release" ? (released.verdict === "REJECTED" ? { state: "refused", text: "Late result refused" } : { state: "done", text: "Job finished" })
      : held ? { state: "holding", text: "Holds version 1" } : { state: "idle", text: "No job" };
  const app: Scene["app"] = !o ? { state: "idle", text: "Not asked yet" }
    : o.action === "read" || o.action === "release" ? { state: seen?.status === "STALE" ? "blocked" : "answered", text: seen?.status === "STALE" ? "No answer yet" : `Closes ${time ?? "?"}` }
      : o.action === "recheck" ? (o.now?.status === "VALID" ? { state: "answered", text: `Closes ${time ?? "?"}` } : { state: "dropped", text: "Reply dropped" })
        : o.action === "seed" || o.action === "hold" ? (reads[0]?.text ? { state: "answered", text: `Closes ${closingTime(reads[0].text) ?? "?"}` } : { state: "idle", text: "No text" })
          : { state: "idle", text: "Not asked yet" };
  return {
    policy: { version, text: version === null ? "Not created yet" : `Version ${version}`, changed: update !== undefined },
    hours: piece("opening-hours"), summary: piece("patient-summary"), answer, storeAnswer: piece("store-answer"),
    worker, app, fence: answer.state === "blocked" ? "closed" : "open",
    active: o ? (STORY.find((s) => s.id === o.action)?.scene.active ?? []) : [],
  };
}

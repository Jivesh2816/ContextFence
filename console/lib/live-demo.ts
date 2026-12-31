import type { Tone } from "./describe";
import type { Freshness } from "./types";

/** The seven things a visitor does on the live system, in order. */
export const ACTIONS = [
  {
    id: "seed", label: "Create the clinic and ask the AI app",
    doing: "You create a fictional clinic whose policy says it closes at 8 PM. An AI app then asks for the saved answer.",
    inside: "ContextFence stores the policy as version 1, builds the opening hours, a summary and an answer from it, and remembers which versions went into each. The app's read is compared with the current versions before any text is returned.",
    why: "Protection starts with knowing what every saved answer was made from.",
  },
  {
    id: "hold", label: "Start a slow background job",
    doing: "You ask for the opening hours to be processed again, and freeze the worker halfway through.",
    inside: "The worker has copied policy version 1 and holds a lease on the job. A demo gate stops it right there. The dispatcher, which hands out new work, is paused too, so that you can see each effect on its own.",
    why: "Slow jobs are normal with AI models. The danger is what happens to the source while they run.",
  },
  {
    id: "update", label: "Change the closing time to 9 PM",
    doing: "You edit the policy. The clinic now closes at 9 PM.",
    inside: "PostgreSQL saves version 2 and a note that something changed, in one transaction. No saved answer has been touched yet.",
    why: "From this moment every answer built from version 1 is out of date, although nothing looks different.",
  },
  {
    id: "read", label: "Ask for the answer again",
    doing: "Another app asks for the same saved answer, right after the change.",
    inside: "The read compares the answer's recorded source versions with the current ones. They no longer match, so the text is withheld.",
    why: "The block does not wait for a cache to expire or a job to run. It takes effect with the first read that starts after the change is saved.",
  },
  {
    id: "release", label: "Let the slow job finish",
    doing: "You unfreeze the worker. It finishes its work with the old closing time and tries to save the result.",
    inside: "Before anything is saved, ContextFence checks the lease, the requested build and every source version again. The worker used version 1, the current one is 2, so the result is refused.",
    why: "Without this check a late job could overwrite a correct answer with an old one.",
  },
  {
    id: "resume", label: "Rebuild what is affected",
    doing: "You switch the dispatcher back on and wait for the rebuild.",
    inside: "It looks up which artifacts depend on the clinic policy and queues only those. Workers rebuild them in order. The store's answer does not depend on the clinic, so nobody touches it.",
    why: "Rebuilding everything after every edit is slow and wastes AI calls.",
  },
  {
    id: "recheck", label: "Check what the AI app was holding",
    doing: "The AI app from step 1 still has a reply prepared from the old text. Before sending it, it asks whether that exact text is still current.",
    inside: "ContextFence checks the exact revision the app read, not the newest one. It is out of date, so the app has to drop its reply, read again and check again.",
    why: "An app may think for seconds between reading and replying. This check comes right before the reply. A change after the check can still slip through.",
  },
] as const;

export type ActionId = (typeof ACTIONS)[number]["id"];
export const isAction = (value: unknown): value is ActionId => ACTIONS.some((a) => a.id === value);

/** One request to the backend, exactly as it was answered. */
export interface Call { method: string; path: string; status: number; body: unknown }

export interface ReadOutcome {
  http: number; status: Freshness; text?: string; reason?: string; revisionId?: string; artifactId?: string;
  sourceVersions?: { slug: string; version: number }[];
  mismatches?: { slug: string; pinned: number | null; current: number }[];
}
export interface CheckOutcome { http: number; status: "VALID" | "STALE" | "UNAVAILABLE"; reason?: string }
export interface Snapshot { slug: string; status: Freshness; generation: number | null; rebuilding: boolean }

export type Outcome =
  | { action: "seed"; read: ReadOutcome }
  | { action: "hold"; gate: string; generation: number; holdSeconds: number }
  | { action: "update"; from: number; to: number }
  | { action: "read"; read: ReadOutcome }
  | { action: "release"; verdict: "REJECTED" | "PUBLISHED" | "NONE"; reason?: string; generation: number }
  | { action: "resume"; scheduled: number | null; rebuilt: string[]; untouched: string[]; read: ReadOutcome }
  | { action: "recheck"; old: CheckOutcome; read: ReadOutcome; now: CheckOutcome | null };

export interface StepResult { workspace: string; outcome: Outcome; artifacts: Snapshot[]; calls: Call[] }
export interface DemoState { enabled: boolean; reason?: string; dispatcherPaused?: boolean }

/** Closing time as it appears in a payload, for example "9 PM" in "9 AM to 9 PM". */
export const closingTime = (text: string | undefined): string | null => text?.match(/\bto (\d{1,2} [AP]M)\b/)?.[1] ?? null;

const quote = (read: ReadOutcome) => (read.text ? `“${read.text}”` : "no text");

/** One plain sentence about what the backend reported. An unexpected result is said to be one, not dressed up. */
export function explain(o: Outcome): { text: string; tone: Tone; expected: boolean } {
  const ok = (text: string, tone: Tone = "good") => ({ text, tone, expected: true });
  const odd = (text: string) => ({ text, tone: "critical" as const, expected: false });
  switch (o.action) {
    case "seed":
      return o.read.status === "FRESH" ? ok(`The answer is current: ${quote(o.read)}`) : odd(`The answer is ${o.read.status}, not FRESH.`);
    case "hold":
      return o.gate === "HOLDING" ? ok(`The worker copied version 1 and is frozen at build ${o.generation}.`, "neutral") : odd(`The worker is ${o.gate}, not frozen.`);
    case "update":
      return ok(`The policy moved from version ${o.from} to version ${o.to}.`, "neutral");
    case "read": {
      const m = o.read.mismatches?.[0];
      return o.read.status === "STALE"
        ? ok(`Blocked with status ${o.read.http}. ${m ? `Built from version ${m.pinned ?? "unknown"} of ${m.slug}, current is ${m.current}. ` : ""}No text was returned.`, "warning")
        : odd(`Expected a blocked read, but the answer is ${o.read.status}.`);
    }
    case "release":
      return o.verdict === "REJECTED" ? ok(`The late result was refused. Reason: ${o.reason}.`, "warning")
        : odd(o.verdict === "PUBLISHED" ? "The result was saved. It must have finished before the policy changed." : "No decision about the late result was recorded in time.");
    case "resume":
      return o.read.status === "FRESH"
        ? ok(`Rebuilt: ${o.rebuilt.join(", ") || "nothing"}. Untouched: ${o.untouched.join(", ") || "nothing"}. The answer now reads ${quote(o.read)}`)
        : odd(`The answer is still ${o.read.status}. The rebuild may need more time.`);
    case "recheck":
      return o.old.status === "STALE" && o.now?.status === "VALID"
        ? ok("The old text was rejected, so the app dropped its reply. The text it read again passed the check.")
        : odd(`The old text was ${o.old.status}, and the new text was ${o.now?.status ?? "not checked"}.`);
  }
}

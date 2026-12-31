/**
 * A small model of the publication check for the Learn page. It follows the order of the checks in
 * PublicationService: lease, generation, source version.
 */
export interface FenceState {
  version: number; generation: number; lease: string | null; revision: number;
  /** What the worker copied when it started, or null while no worker is at work. */
  worker: { version: number; generation: number; lease: string } | null;
  last: { text: string; tone: "good" | "warning" | "neutral" };
}
export type FenceAction = "edit" | "request" | "claim" | "publish";

export const INITIAL: FenceState = {
  version: 1, generation: 1, lease: null, revision: 1, worker: null,
  last: { text: "Everything matches. Let a worker start, then change something behind its back.", tone: "neutral" },
};

const token = (n: number) => `worker ${String.fromCharCode(64 + n)}`;
const say = (text: string, tone: FenceState["last"]["tone"] = "neutral") => ({ text, tone });

export function step(s: FenceState, action: FenceAction): FenceState {
  switch (action) {
    case "edit":
      return { ...s, version: s.version + 1, last: say(`Source version is now ${s.version + 1}. Saved results from version ${s.version} are blocked from here on.`) };
    case "request":
      return { ...s, generation: s.generation + 1, last: say(`Build ${s.generation + 1} is wanted now. Older builds may no longer publish.`) };
    case "claim": {
      const lease = token(s.lease ? s.lease.charCodeAt(s.lease.length - 1) - 63 : 1);
      // The first worker keeps working on its old copy. It does not know that it was replaced.
      if (s.worker) return { ...s, lease, last: say(`The lease moved to ${lease}. ${s.worker.lease} is still working and does not know it.`) };
      return { ...s, lease, worker: { version: s.version, generation: s.generation, lease }, last: say(`${lease} copied version ${s.version} and works on build ${s.generation}.`) };
    }
    case "publish": {
      if (!s.worker) return s;
      const { worker } = s;
      const rejected = (code: string, why: string): FenceState => ({ ...s, worker: null, last: say(`Refused (${code}): ${why}`, "warning") });
      if (worker.lease !== s.lease) return rejected("LEASE_LOST", `${s.lease} owns the job now, not ${worker.lease}.`);
      if (worker.generation !== s.generation) return rejected("STALE_GENERATION", `it worked on build ${worker.generation}, but build ${s.generation} is wanted.`);
      if (worker.version !== s.version) return rejected("STALE_INPUT", `it used version ${worker.version}, but version ${s.version} is current.`);
      return { ...s, worker: null, revision: s.revision + 1, last: say(`Published as a new revision, built from version ${s.version}.`, "good") };
    }
  }
}

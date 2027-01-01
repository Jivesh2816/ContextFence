import "server-only";
import type { ActionId, Call, CheckOutcome, ReadOutcome, Snapshot, StepResult } from "./live-demo";
import { backend } from "./proxy";

// Fictional text only.
const POLICY = (closing: string) => `Maple Clinic (fictional) policy.\nOpening hours: 9 AM to ${closing}, Monday to Friday\n`;
const VISIT_RULES = "Walk-ins are welcome until one hour before closing. Bring your health card.";
const STORE_POLICY = "Birch Store (fictional) accepts returns within 30 days. A receipt is required.";

/** The worker opens a forgotten gate by itself after this time (DemoGates.MAX_HOLD_SECONDS). */
const HOLD_SECONDS = 60;

/** An error whose message is meant for the visitor. */
export class DemoError extends Error {
  constructor(message: string, readonly status = 502, readonly restart?: ActionId) {
    super(message);
  }
}

interface Reply<T> { status: number; body: T }
interface ArtifactItem extends Snapshot { id: string; desiredGeneration: number }
interface Event { type: string; createdAt: string; metadata: Record<string, unknown> }

/** Talks to the backend for one step and keeps every answered request, so that the page can show what really happened. */
class Session {
  readonly calls: Call[] = [];

  constructor(readonly workspace = "") {}

  private async send<T>(base: string, token: string, method: string, path: string, body?: unknown, headers = {}): Promise<Reply<T>> {
    let response: Response;
    try {
      response = await fetch(base + path, {
        method, cache: "no-store", signal: AbortSignal.timeout(5_000),
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      const late = error instanceof Error && error.name === "TimeoutError";
      throw new DemoError(`The ContextFence ${base === backend.worker ? "worker" : "API"} ${late ? "did not answer in time" : "cannot be reached"}.`, 503);
    }
    const json = (await response.json().catch(() => null)) as T;
    // Repeated polling answers replace each other. Only the last one matters.
    const call = { method, path, status: response.status, body: json };
    const last = this.calls.at(-1);
    if (last && last.method === "GET" && last.method === method && last.path === path) this.calls.pop();
    this.calls.push(call);
    return { status: response.status, body: json };
  }

  private static require<T>({ status, body }: Reply<T>): T {
    if (status >= 400) throw new DemoError((body as { message?: string } | null)?.message ?? `The backend answered with status ${status}.`);
    return body;
  }

  private path = (path: string) => `/api/v1/workspaces${this.workspace ? `/${this.workspace}` : ""}${path}`;

  admin = async <T>(method: string, path: string, body?: unknown) =>
    Session.require(await this.send<T>(backend.api, backend.adminToken(), method, this.path(path), body));

  worker = async <T>(method: "GET" | "POST", path = "") =>
    Session.require(await this.send<T>(backend.worker, backend.adminToken(), method, `/demo${path}`));

  /** What an application may do: the read token only. Blocked answers are results here, not errors. */
  private async asReader<T>(method: string, path: string, body?: unknown, run?: string): Promise<Reply<T>> {
    const reply = await this.send<T>(backend.api, backend.readToken(), method, this.path(path), body, run ? { "X-ContextFence-Run": run } : {});
    if (typeof (reply.body as { status?: unknown } | null)?.status !== "string") Session.require({ ...reply, status: Math.max(reply.status, 400) });
    return reply;
  }

  async read(artifact: string, run?: string): Promise<ReadOutcome> {
    const { status, body } = await this.asReader<ReadOutcome & { payload?: { text: string } }>("GET", `/artifacts/${artifact}`, undefined, run);
    return {
      http: status, status: body.status, text: body.payload?.text, reason: body.reason, artifactId: artifact,
      revisionId: body.revisionId, sourceVersions: body.sourceVersions, mismatches: body.mismatches,
    };
  }

  async revalidate(artifactId: string, revisionId: string, run: string): Promise<CheckOutcome> {
    const { status, body } = await this.asReader<CheckOutcome>("POST", "/context/revalidate", { contexts: [{ artifactId, revisionId }] }, run);
    return { http: status, status: body.status, reason: body.reason };
  }

  async artifacts(): Promise<ArtifactItem[]> {
    return (await this.admin<{ items: ArtifactItem[] }>("GET", "/artifacts?limit=200")).items;
  }

  async find(slug: string): Promise<ArtifactItem> {
    const match = (await this.artifacts()).find((a) => a.slug === slug);
    if (!match) throw new DemoError("This workspace was not created by this demo. Start again with step 1.", 409, "seed");
    return match;
  }

  result(outcome: StepResult["outcome"], artifacts: ArtifactItem[]): StepResult {
    return {
      workspace: this.workspace, outcome, calls: this.calls,
      artifacts: artifacts.map(({ slug, status, generation, rebuilding }) => ({ slug, status, generation, rebuilding })),
    };
  }
}

/** Repeats a read until it yields a value. A single lost answer is not the end, but the last one is reported. */
async function until<T>(seconds: number, attempt: () => Promise<T | undefined>): Promise<T | undefined> {
  let lost: unknown;
  for (const end = Date.now() + seconds * 1_000; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    try {
      const value = await attempt();
      if (value !== undefined) return value;
      lost = undefined;
    } catch (error) {
      if (!(error instanceof DemoError && error.status === 503)) throw error;
      lost = error;
    }
  }
  if (lost) throw lost;
}

/** Groups the simulated agent's calls on the timeline. It is the same agent for the whole workspace. */
const agentRun = (workspace: string) => `demo-agent-${workspace.slice(0, 8)}`;

async function waitForFresh(s: Session, artifact: string, run?: string): Promise<ReadOutcome> {
  await until(20, async () => ((await s.artifacts()).find((a) => a.id === artifact)?.status === "FRESH" ? true : undefined));
  return s.read(artifact, run);
}

export interface Held { artifactId: string; revisionId: string }

export const steps: Record<ActionId, (workspace: string, held?: Held) => Promise<StepResult>> = {
  async seed() {
    // An abandoned run may have left the dispatcher paused.
    await new Session().worker("POST", "/dispatcher/resume");
    const { id } = await new Session().admin<{ id: string }>("POST", "", { slug: `clinic-${Date.now().toString(36)}` });
    const s = new Session(id);
    const source = async (slug: string, content: string) => (await s.admin<{ id: string }>("POST", "/sources", { slug, content })).id;
    const artifact = async (slug: string, recipeType: string, config: object, sourceIds: string[], artifactIds: string[]) =>
      (await s.admin<{ id: string }>("POST", "/artifacts", { slug, recipeType, config, sourceIds, artifactIds })).id;
    const policy = await source("clinic-policy", POLICY("8 PM"));
    const rules = await source("visit-rules", VISIT_RULES);
    const store = await source("store-policy", STORE_POLICY);
    const hours = await artifact("opening-hours", "EXTRACT_FIELD", { field: "Opening hours" }, [policy], []);
    const summary = await artifact("patient-summary", "TEMPLATE", { template: "Open {{opening-hours}}. {{visit-rules}}" }, [rules], [hours]);
    const answer = await artifact("clinic-answer", "SUMMARY", { maxSentences: 2 }, [], [summary]);
    const storeAnswer = await artifact("store-answer", "SUMMARY", { maxSentences: 1 }, [store], []);
    await waitForFresh(s, storeAnswer);
    const read = await waitForFresh(s, answer, agentRun(id));
    return s.result({ action: "seed", read }, await s.artifacts());
  },

  async hold(workspace) {
    const s = new Session(workspace);
    const hours = await s.find("opening-hours");
    await s.worker("POST", "/dispatcher/pause");
    await s.worker("POST", `/workers/${hours.id}/hold`);
    const { generation } = await s.admin<{ generation: number }>("POST", `/artifacts/${hours.id}/rebuild`);
    const gate = await until(10, async () => {
      const state = (await s.worker<{ workerGates: Record<string, string> }>("GET")).workerGates[hours.id];
      return state === "HOLDING" ? state : undefined;
    });
    if (!gate) throw new DemoError("The worker did not pick up the job in time. Try this step again.", 504, "hold");
    return s.result({ action: "hold", gate, generation, holdSeconds: HOLD_SECONDS }, await s.artifacts());
  },

  async update(workspace) {
    const s = new Session(workspace);
    const hours = await s.find("opening-hours");
    // Without a frozen worker there would be no late result to refuse, and the next steps would make no sense.
    if ((await s.worker<{ workerGates: Record<string, string> }>("GET")).workerGates[hours.id] !== "HOLDING") {
      throw new DemoError(`The worker was frozen for ${HOLD_SECONDS} seconds and then let go by itself. Start the slow job again.`, 409, "hold");
    }
    const policy = (await s.admin<{ items: { id: string; slug: string; currentVersion: number }[] }>("GET", "/sources?limit=200"))
      .items.find((item) => item.slug === "clinic-policy");
    if (!policy) throw new DemoError("This workspace was not created by this demo. Start again with step 1.", 409, "seed");
    const from = policy.currentVersion;
    await s.admin("PATCH", `/sources/${policy.id}`, { expectedVersion: from, content: POLICY(from % 2 === 1 ? "9 PM" : "8 PM") });
    return s.result({ action: "update", from, to: from + 1 }, await s.artifacts());
  },

  async read(workspace) {
    const s = new Session(workspace);
    const read = await s.read((await s.find("clinic-answer")).id);
    return s.result({ action: "read", read }, await s.artifacts());
  },

  async release(workspace) {
    const s = new Session(workspace);
    const hours = await s.find("opening-hours");
    await s.worker("POST", `/workers/${hours.id}/release`);
    const generation = hours.desiredGeneration;
    const decision = await until(10, async () =>
      (await s.admin<{ items: Event[] }>("GET", `/events?artifactId=${hours.id}&limit=50`)).items.find((e) =>
        (e.type === "PUBLICATION_REJECTED" || e.type === "REVISION_PUBLISHED") && e.metadata.generation === generation));
    return s.result({
      action: "release", generation, reason: decision?.metadata.reason as string | undefined,
      verdict: !decision ? "NONE" : decision.type === "PUBLICATION_REJECTED" ? "REJECTED" : "PUBLISHED",
    }, await s.artifacts());
  },

  async resume(workspace) {
    const s = new Session(workspace);
    const before = await s.artifacts();
    const answer = await s.find("clinic-answer");
    await s.worker("POST", "/dispatcher/resume");
    const read = await waitForFresh(s, answer.id);
    const after = await s.artifacts();
    const changed = (a: ArtifactItem) => before.find((b) => b.id === a.id)?.generation !== a.generation;
    const events = (await s.admin<{ items: Event[] }>("GET", "/events?limit=50")).items;
    const dispatched = events.find((e) => e.type === "EVENT_DISPATCHED")?.metadata.affectedArtifacts;
    return s.result({
      action: "resume", read, scheduled: typeof dispatched === "number" ? dispatched : null,
      rebuilt: after.filter(changed).map((a) => a.slug), untouched: after.filter((a) => !changed(a)).map((a) => a.slug),
    }, after);
  },

  async recheck(workspace, held) {
    if (!held) throw new DemoError("The app has not read anything yet. Start again with step 1.", 409, "seed");
    const s = new Session(workspace);
    const run = agentRun(workspace);
    const old = await s.revalidate(held.artifactId, held.revisionId, run);
    const read = await s.read(held.artifactId, run);
    const now = read.revisionId ? await s.revalidate(held.artifactId, read.revisionId, run) : null;
    return s.result({ action: "recheck", old, read, now }, await s.artifacts());
  },
};

/** Whether the worker's demo controls answer, and whether an earlier run left the dispatcher paused. */
export async function demoState(): Promise<{ dispatcherPaused: boolean }> {
  return new Session().worker("GET");
}

/** Undoes whatever an abandoned run left behind. */
export async function reset(workspace?: string) {
  const s = new Session(workspace);
  if (workspace) {
    const hours = (await s.artifacts()).find((a) => a.slug === "opening-hours");
    if (hours) await s.worker("POST", `/workers/${hours.id}/release`);
  }
  await s.worker("POST", "/dispatcher/resume");
}

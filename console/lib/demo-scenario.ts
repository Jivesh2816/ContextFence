import "server-only";
import { backend } from "./proxy";

// Fictional text only.
const HOURS = (range: string) => `Maple Clinic (fictional) referral desk.\nIntake hours: ${range}, Monday to Friday\n`;
const ELIGIBILITY = "Referrals need a completed form. Forms are valid for 90 days. Walk-ins are not accepted.";
const RETURNS = "Birch Store (fictional) accepts returns within 30 days. A receipt is required.";

async function call<T>(base: string, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${backend.adminToken()}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
  const json = await response.json();
  if (!response.ok) throw new Error(json.message ?? `HTTP ${response.status}`);
  return json;
}

const api = <T>(method: string, path: string, body?: unknown) => call<T>(backend.api, method, `/api/v1/workspaces${path}`, body);
const worker = (path: string) => call<unknown>(backend.worker, "POST", `/demo${path}`);

async function find(workspace: string, kind: "sources" | "artifacts", slug: string) {
  const page = await api<{ items: { id: string; slug: string; currentVersion?: number }[] }>("GET", `/${workspace}/${kind}?limit=200`);
  const match = page.items.find((item) => item.slug === slug);
  if (!match) throw new Error("This workspace was not created by the demo. Seed a new one first.");
  return match;
}

export const steps = {
  async seed(): Promise<{ workspace: string }> {
    const { id } = await api<{ id: string }>("POST", "", { slug: `console-${Date.now().toString(36)}` });
    const source = (slug: string, content: string) => api<{ id: string }>("POST", `/${id}/sources`, { slug, content });
    const artifact = (slug: string, recipeType: string, config: object, sourceIds: string[], artifactIds: string[]) =>
      api<{ id: string }>("POST", `/${id}/artifacts`, { slug, recipeType, config, sourceIds, artifactIds });
    const intake = await source("intake-hours", HOURS("8 AM to 4 PM"));
    const eligibility = await source("eligibility", ELIGIBILITY);
    const returns = await source("return-policy", RETURNS);
    const hours = await artifact("hours", "EXTRACT_FIELD", { field: "Intake hours" }, [intake.id], []);
    const summary = await artifact("policy-summary", "TEMPLATE", { template: "Open {{hours}}. {{eligibility}}" }, [eligibility.id], [hours.id]);
    await artifact("intake-answer", "SUMMARY", { maxSentences: 2 }, [], [summary.id]);
    await artifact("return-answer", "SUMMARY", { maxSentences: 1 }, [returns.id], []);
    return { workspace: id };
  },
  async hold(workspace: string) {
    const hours = await find(workspace, "artifacts", "hours");
    await worker("/dispatcher/pause");
    await worker(`/workers/${hours.id}/hold`);
    await api("POST", `/${workspace}/artifacts/${hours.id}/rebuild`);
  },
  async update(workspace: string) {
    const source = await find(workspace, "sources", "intake-hours");
    const version = source.currentVersion ?? 1;
    const range = version % 2 === 1 ? "9 AM to 5 PM" : "8 AM to 4 PM";
    await api("PATCH", `/${workspace}/sources/${source.id}`, { expectedVersion: version, content: HOURS(range) });
  },
  async release(workspace: string) {
    await worker(`/workers/${(await find(workspace, "artifacts", "hours")).id}/release`);
  },
  async resume() {
    await worker("/dispatcher/resume");
  },
};

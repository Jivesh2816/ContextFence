const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const READABLE = new RegExp(
  `^workspaces(/${UUID}/(sources|artifacts|artifacts/${UUID}|artifacts/${UUID}/lineage|graph|jobs|events|metrics/summary))?$`,
  "i",
);

/** The browser can only reach these read-only routes, whatever path it asks the proxy for. */
export function isReadablePath(path: string): boolean {
  return READABLE.test(path);
}

export const backend = {
  api: process.env.CONTEXTFENCE_API_URL ?? "http://127.0.0.1:8080",
  worker: process.env.CONTEXTFENCE_WORKER_URL ?? "http://127.0.0.1:8081",
  readToken: () => process.env.CONTEXTFENCE_READ_TOKEN ?? "",
  adminToken: () => process.env.CONTEXTFENCE_ADMIN_TOKEN ?? "",
  demoControls: () => process.env.CONTEXTFENCE_DEMO_CONTROLS === "true",
};

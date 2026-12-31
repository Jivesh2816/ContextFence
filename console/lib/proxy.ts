const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const READABLE = new RegExp(
  `^workspaces(/${UUID}/(sources|artifacts|artifacts/${UUID}|artifacts/${UUID}/lineage|graph|jobs|events|metrics/summary))?$`,
  "i",
);

/** The browser can only reach these read-only routes, whatever path it asks the proxy for. */
export function isReadablePath(path: string): boolean {
  return READABLE.test(path);
}

/**
 * Demo controls answer only to a loopback name. A foreign page that points its own domain at 127.0.0.1 (DNS
 * rebinding) counts as same-origin to the browser, but still sends its own name in the Host header.
 */
export function isLoopbackHost(host: string | null): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i.test(host ?? "");
}

export const backend = {
  api: process.env.CONTEXTFENCE_API_URL ?? "http://127.0.0.1:8080",
  worker: process.env.CONTEXTFENCE_WORKER_URL ?? "http://127.0.0.1:8081",
  readToken: () => process.env.CONTEXTFENCE_READ_TOKEN ?? "",
  adminToken: () => process.env.CONTEXTFENCE_ADMIN_TOKEN ?? "",
  demoControls: () => process.env.CONTEXTFENCE_DEMO_CONTROLS === "true",
};

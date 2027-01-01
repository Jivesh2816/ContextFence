import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

const WS = "11111111-2222-3333-4444-555555555555";
const LOCAL = { host: "localhost:3000", "sec-fetch-site": "same-origin" };
const fetched = vi.fn();

const post = (body: unknown, headers: Record<string, string> = LOCAL) =>
  POST(new NextRequest("http://localhost:3000/api/demo", { method: "POST", headers, body: JSON.stringify(body) }));
const get = (headers: Record<string, string> = LOCAL) => GET(new NextRequest("http://localhost:3000/api/demo", { headers }));

beforeEach(() => {
  vi.stubEnv("CONTEXTFENCE_DEMO_CONTROLS", "true");
  vi.stubEnv("CONTEXTFENCE_ADMIN_TOKEN", "secret-admin");
  vi.stubEnv("CONTEXTFENCE_READ_TOKEN", "secret-reader");
  fetched.mockReset().mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.7:8081"));
  vi.stubGlobal("fetch", fetched);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("does nothing unless demo controls are switched on", async () => {
  vi.stubEnv("CONTEXTFENCE_DEMO_CONTROLS", "false");
  expect((await post({ step: "seed" })).status).toBe(404);
  expect(await (await get()).json()).toMatchObject({ enabled: false });
  expect(fetched).not.toHaveBeenCalled();
});

it.each([
  ["another site", { ...LOCAL, "sec-fetch-site": "cross-site" }],
  ["a missing fetch header", { host: "localhost:3000" }],
  ["a foreign name pointing here", { ...LOCAL, host: "attacker.example:3000" }],
  ["another computer", { ...LOCAL, host: "192.168.0.5:3000" }],
])("refuses requests from %s, for reading and for acting", async (_, headers) => {
  for (const step of ["seed", "hold", "update", "read", "release", "resume", "recheck", "reset"]) {
    expect((await post({ step, workspace: WS }, headers as Record<string, string>)).status).toBe(403);
  }
  expect(await (await get(headers as Record<string, string>)).json()).toMatchObject({ enabled: false });
  expect(fetched).not.toHaveBeenCalled();
});

it("refuses unknown steps and malformed workspaces before calling the backend", async () => {
  expect((await post({ step: "delete", workspace: WS })).status).toBe(400);
  expect((await post({ step: "constructor", workspace: WS })).status).toBe(400);
  expect((await post({ step: "update", workspace: "../../admin" })).status).toBe(400);
  expect((await post(null)).status).toBe(400);
  expect(fetched).not.toHaveBeenCalled();
});

it("reports an unreachable backend without tokens or addresses", async () => {
  const response = await post({ step: "update", workspace: WS });
  expect(response.status).toBe(503);
  const text = await response.text();
  expect(text).toContain("cannot be reached");
  expect(text).not.toMatch(/secret|10\.0\.0\.7|8081/);
});

it("asks to freeze the worker again when it is no longer frozen, and does not touch the source", async () => {
  fetched.mockImplementation(async (url: string) => Response.json(url.endsWith("/demo")
    ? { dispatcherPaused: true, workerGates: {} }
    : { items: [{ id: "a1", slug: "opening-hours", status: "FRESH", generation: 1, desiredGeneration: 2, rebuilding: false }] }));
  const response = await post({ step: "update", workspace: WS });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ restart: "hold" });
  expect(fetched.mock.calls.every(([, init]) => init.method === "GET")).toBe(true);
});

it("survives one lost answer while it waits, and still reports the backend's decision", async () => {
  let lost = false;
  fetched.mockImplementation(async (url: string) => {
    if (url.includes("/events")) {
      if (!lost) {
        lost = true;
        throw new DOMException("timed out", "TimeoutError");
      }
      return Response.json({ items: [{ type: "PUBLICATION_REJECTED", metadata: { generation: 2, reason: "STALE_INPUT" } }] });
    }
    return Response.json({ items: [{ id: "a1", slug: "opening-hours", status: "STALE", generation: 1, desiredGeneration: 2, rebuilding: true }] });
  });
  const body = await (await post({ step: "release", workspace: WS })).json();
  expect(lost).toBe(true);
  expect(body.outcome).toMatchObject({ verdict: "REJECTED", reason: "STALE_INPUT" });
});

it("reads as an application does, with the read token, and passes a blocked answer on unchanged", async () => {
  const blocked = { artifactId: "a1", status: "STALE", reason: "SOURCE_VERSION_CHANGED", mismatches: [{ slug: "clinic-policy", pinned: 1, current: 2 }] };
  fetched.mockImplementation(async (url: string) => url.endsWith("/artifacts/a1")
    ? Response.json(blocked, { status: 409 })
    : Response.json({ items: [{ id: "a1", slug: "clinic-answer", status: "STALE", generation: 1, desiredGeneration: 1, rebuilding: true }] }));
  const response = await post({ step: "read", workspace: WS });
  const body = await response.json();
  expect(body.outcome).toMatchObject({ action: "read", read: { http: 409, status: "STALE" } });
  expect(body.calls).toContainEqual({ method: "GET", path: `/api/v1/workspaces/${WS}/artifacts/a1`, status: 409, body: blocked });
  const read = fetched.mock.calls.find(([url]) => url.endsWith("/artifacts/a1"))!;
  expect(read[1].headers.Authorization).toBe("Bearer secret-reader");
  expect(JSON.stringify(body)).not.toContain("secret");
});

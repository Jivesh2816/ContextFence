import { NextRequest, NextResponse } from "next/server";
import { DemoError, demoState, reset, steps, type Held } from "@/lib/demo-scenario";
import { isAction } from "@/lib/live-demo";
import { backend, isLoopbackHost } from "@/lib/proxy";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Local demo controls. Off unless explicitly enabled, and only for this site itself, opened locally. */
function refusal(request: NextRequest) {
  if (!backend.demoControls()) return { status: 404, message: "Demo controls are disabled." };
  if (request.headers.get("sec-fetch-site") !== "same-origin" || !isLoopbackHost(request.headers.get("host"))) {
    return { status: 403, message: "Demo controls only work on the computer that runs ContextFence, opened as localhost." };
  }
  return null;
}

/** Tells the page whether the controls can be used at all. Changes nothing. */
export async function GET(request: NextRequest) {
  const refused = refusal(request);
  if (refused) return reply({ enabled: false, reason: refused.message });
  try {
    return reply({ enabled: true, dispatcherPaused: (await demoState()).dispatcherPaused });
  } catch (error) {
    return reply({ enabled: false, reason: message(error) });
  }
}

export async function POST(request: NextRequest) {
  const refused = refusal(request);
  if (refused) return reply({ message: refused.message }, refused.status);
  const body = (await request.json().catch(() => null)) as { step?: unknown; workspace?: unknown; held?: Partial<Held> } | null;
  const step = body?.step;
  const workspace = isUuid(body?.workspace) ? body.workspace : undefined;
  try {
    if (step === "reset") {
      await reset(workspace);
      return reply({ workspace });
    }
    if (!isAction(step)) return reply({ message: "Unknown step." }, 400);
    if (step !== "seed" && !workspace) return reply({ message: "Start with step 1.", restart: "seed" }, 400);
    const { artifactId, revisionId } = body?.held ?? {};
    const held = isUuid(artifactId) && isUuid(revisionId) ? { artifactId, revisionId } : undefined;
    return reply(await steps[step](workspace ?? "", held));
  } catch (error) {
    if (error instanceof DemoError) return reply({ message: error.message, restart: error.restart }, error.status);
    return reply({ message: message(error) }, 502);
  }
}

/** Only messages written for visitors leave the server. */
const message = (error: unknown) => (error instanceof DemoError ? error.message : "The step failed unexpectedly.");

import { NextRequest, NextResponse } from "next/server";
import { steps } from "@/lib/demo-scenario";
import { backend, isLoopbackHost } from "@/lib/proxy";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f-]{36}$/i;

/** Local demo controls. Off unless explicitly enabled, and only for this site itself, opened locally. */
export async function POST(request: NextRequest) {
  if (!backend.demoControls()) return NextResponse.json({ message: "Demo controls are disabled." }, { status: 404 });
  if (request.headers.get("sec-fetch-site") !== "same-origin" || !isLoopbackHost(request.headers.get("host"))) {
    return NextResponse.json({ message: "Cross-site requests are not allowed." }, { status: 403 });
  }
  const { step, workspace } = (await request.json().catch(() => ({}))) as { step?: string; workspace?: string };
  try {
    if (step === "seed") return NextResponse.json(await steps.seed());
    if (!workspace || !UUID.test(workspace)) return NextResponse.json({ message: "Seed a workspace first." }, { status: 400 });
    if (step === "hold" || step === "update" || step === "release" || step === "resume") {
      await steps[step](workspace);
      return NextResponse.json({ workspace });
    }
    return NextResponse.json({ message: "Unknown step." }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ message: error instanceof Error ? error.message : "Step failed." }, { status: 502 });
  }
}

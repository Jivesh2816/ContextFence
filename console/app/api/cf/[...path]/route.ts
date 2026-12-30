import { NextRequest, NextResponse } from "next/server";
import { backend, isReadablePath } from "@/lib/proxy";

export const dynamic = "force-dynamic";

/** Read-only proxy. The token stays on the server and only allow-listed GET routes pass. */
export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const path = (await context.params).path.join("/");
  if (!isReadablePath(path)) {
    return NextResponse.json({ code: "NOT_FOUND", message: "unknown route" }, { status: 404 });
  }
  try {
    const upstream = await fetch(`${backend.api}/api/v1/${path}${request.nextUrl.search}`, {
      headers: { Authorization: `Bearer ${backend.readToken()}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { code: "UNAVAILABLE", message: "The ContextFence API cannot be reached." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}

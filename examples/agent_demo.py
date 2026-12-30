"""An agent holds v1 while v2 commits. The check rejects its prepared answer, and it starts over or abstains.

Usage: ./scripts/run-agent-demo.sh   (needs the local stack, because it also stops PostgreSQL for a moment)
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path

from contextfence import ContextFenceAdmin, Fresh
from contextfence_mcp.telemetry import TracedTransport, configure
from opentelemetry.context import Context

from agent import CooperativeAgent, mcp_tools, tracer
from fixtures import API_URL, HOURS_V2, seed
from race_demo import WorkerControls, check, eventually

ROOT = Path(__file__).resolve().parent.parent
READ_TOKEN = os.environ.get("CONTEXTFENCE_READ_TOKEN", "local-demo-reader")
TOOLS = ["check_context_version", "get_data_provenance", "get_fresh_context", "revalidate_context"]


def prepare_reply(texts: list[str]) -> str:
    """Stands in for a model call: a fixed reply that carries the facts it was given."""
    return "Thanks for asking! " + " ".join(texts)


def compose(*args: str) -> None:
    subprocess.run(["docker", "compose", *args], cwd=ROOT, check=True, capture_output=True, text=True)


@contextmanager
def outage_while_prepared(agent: CooperativeAgent):
    """Stops the database at the moment the agent has prepared its answer, and starts it again afterwards."""

    def stop() -> None:
        compose("stop", "-t", "2", "postgres")
        print("       postgres stopped")

    agent.while_prepared = stop
    try:
        yield
    finally:
        compose("up", "-d", "--wait", "postgres")


def editor_updates(cf: ContextFenceAdmin, source: str) -> int:
    """Somebody else's request, so it gets its own trace instead of joining the agent's."""
    with tracer.start_as_current_span("demo.editor", context=Context()):
        return cf.update_source(source, 1, HOURS_V2)


def rejected_builds(cf: ContextFenceAdmin, artifact: str) -> list[dict]:
    return [e for e in cf.list_events(artifactId=artifact) if e["type"] == "PUBLICATION_REJECTED"]


def say(message: str) -> None:
    print(f"       agent {message}")


def main() -> None:
    started = time.monotonic()
    controls = WorkerControls()
    stop_tracing = configure("contextfence-agent")
    ws = seed("agent-demo", transport=TracedTransport())
    cf = ws.admin
    hours = ws.artifacts["hours"]
    contexts = [ws.artifacts["intake-answer"], ws.artifacts["return-answer"]]
    print(f"workspace {ws.slug} ({cf.workspace_id})")
    for artifact in contexts:
        check(isinstance(cf.wait_for_fresh(artifact, timeout=30), Fresh), "context is built")

    with mcp_tools(API_URL, cf.workspace_id, READ_TOKEN) as tools:
        print("\n1. The agent connects over MCP")
        check(sorted(tools.names()) == TOOLS, f"it sees four read-only tools: {', '.join(TOOLS)}")

        print("\n2. A source changes while the agent is working. The dispatcher is paused, so nothing is rebuilt yet")

        def source_changes() -> None:
            if not agent_moves:
                agent_moves.append("v2")
                check(editor_updates(cf, ws.sources["intake-hours"]) == 2, "intake-hours v2 committed")
                controls.release(hours)

        def rebuild_starts() -> None:
            eventually("the late v1 build to be rejected", lambda: rejected_builds(cf, hours))
            check(True, "a build that had also started from v1 was refused publication")
            stale = tools.call("get_fresh_context", artifactId=contexts[0])
            check(stale["status"] == "STALE" and stale["payload"] is None, "the old context is not served again either")
            provenance = tools.call("get_data_provenance", artifactId=contexts[0])
            behind = [
                f"{s['slug']} v{s['pinned']} -> v{s['current']}"
                for s in provenance["sources"]
                if s["pinned"] != s["current"]
            ]
            check(behind == ["intake-hours v1 -> v2"], f"provenance names the cause: {behind[0]}")
            controls.resume_dispatcher()

        agent_moves: list[str] = []
        controls.pause_dispatcher()
        controls.hold(hours)
        try:
            cf.rebuild(hours)
            eventually("a slow worker pinned v1", lambda: controls.is_holding(hours))
            first = CooperativeAgent(
                tools, contexts, prepare_reply, log=say, while_prepared=source_changes, after_discard=rebuild_starts
            ).run()
        finally:
            controls.release(hours)
            controls.resume_dispatcher()
        check(first.discarded == ["SOURCE_VERSION_CHANGED"], "the answer prepared from v1 was discarded")
        check(
            first.status == "ANSWERED" and "9 AM" in first.answer and "8 AM" not in first.answer,
            "a new answer was prepared from v2 and passed its check",
        )
        print(f"       {first.answer!r}")

        print("\n3. PostgreSQL stops while the agent holds a prepared answer")
        with_outage = CooperativeAgent(tools, contexts, prepare_reply, log=say, max_wait=4)
        with outage_while_prepared(with_outage):
            second = with_outage.run()
        check(second.status == "ABSTAINED" and second.answer is None, "nothing could be verified, so it gave no answer")

        print("\n4. PostgreSQL is back")
        eventually("a fresh read", lambda: isinstance(cf.get_artifact(contexts[0]), Fresh), timeout=60)
        third = CooperativeAgent(tools, contexts, prepare_reply, log=say).run()
        check(third.status == "ANSWERED" and third.prepared == 1, "the agent answers again at the first attempt")

        report = {
            "workspace": {"id": cf.workspace_id, "slug": ws.slug, "sources": ws.sources, "artifacts": ws.artifacts},
            "tools": TOOLS,
            "runs": [
                {"scenario": name, **{k: v for k, v in vars(run).items() if k != "answer"}, "answer": run.answer}
                for name, run in [("source changes", first), ("database stops", second), ("recovered", third)]
            ],
            "mcpTranscript": tools.transcript,
        }
    stop_tracing()
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "examples" / "out" / "agent-demo.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"\nPASSED in {time.monotonic() - started:.1f}s. MCP transcript: {target}")


if __name__ == "__main__":
    main()

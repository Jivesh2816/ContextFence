"""Does checking the held context right before answering stop obsolete answers, and what does it cost?

The same deterministic agent runs the same schedule twice: once trusting its first guarded read, once revalidating
the exact revisions it used. Every context access goes through a real MCP stdio session.

./scripts/run-benchmark.sh agent [--repetitions N]
"""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import re
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass

from run import environment, percentile

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "examples"))

from agent import CooperativeAgent, McpTools, mcp_tools  # noqa: E402
from contextfence import ContextFenceAdmin, Fresh  # noqa: E402

API_URL = f"http://127.0.0.1:{os.environ.get('CONTEXTFENCE_API_PORT', '8080')}"
ADMIN_TOKEN = os.environ.get("CONTEXTFENCE_ADMIN_TOKEN", "local-demo-admin")
READ_TOKEN = os.environ.get("CONTEXTFENCE_READ_TOKEN", "local-demo-reader")
STRATEGIES = {"read_only": False, "read_and_revalidate": True}


class Facts:
    """Two unrelated facts. Each text names its own version, so an answer shows exactly what it was made from."""

    def __init__(self) -> None:
        self.api = ContextFenceAdmin.create_workspace(
            API_URL, f"agent-eval-{time.time_ns():x}", ADMIN_TOKEN, timeout=10
        )
        self.versions = {"hours": 1, "returns": 1}
        self.sources = {name: self.api.create_source(name, self.text(name, 1)) for name in self.versions}
        self.artifacts = {
            name: self.api.register_artifact(
                f"{name}-context", "TEMPLATE", {"template": f"{{{{{name}}}}}"}, sources=[id_]
            )
            for name, id_ in self.sources.items()
        }
        self.settle()

    @staticmethod
    def text(name: str, version: int) -> str:
        return f"[{name} v{version}]"

    def update(self, name: str) -> None:
        version = self.versions[name]
        self.versions[name] = self.api.update_source(self.sources[name], version, self.text(name, version + 1))

    def replace(self, name: str) -> None:
        """Publishes a new revision from unchanged sources."""
        before = self.api.get_artifact(self.artifacts[name]).revision_id
        self.api.rebuild(self.artifacts[name])
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            now = self.api.get_artifact(self.artifacts[name])
            if isinstance(now, Fresh) and now.revision_id != before:
                return
            time.sleep(0.02)
        raise RuntimeError("no replacement was published")

    def settle(self) -> None:
        for artifact in self.artifacts.values():
            if not isinstance(self.api.wait_for_fresh(artifact, timeout=60), Fresh):
                raise RuntimeError("the workspace did not become fresh")


def postgres(*command: str) -> None:
    subprocess.run(["docker", "compose", *command, "postgres"], cwd=ROOT, check=True, capture_output=True)


@dataclass(frozen=True)
class Scenario:
    """``event`` happens once, after the first answer was prepared and before it is checked or returned."""

    description: str
    contexts: tuple[str, ...]
    event: Callable[[Facts], None] | None
    after_answer: Callable[[Facts], None] | None = None
    outage: bool = False
    concurrent: bool = False


SCENARIOS = {
    "no_update": Scenario("nothing changes", ("hours",), None),
    "update_before_check": Scenario(
        "the source changes while the answer is prepared", ("hours",), lambda f: f.update("hours")
    ),
    "one_of_two_changes": Scenario("one of two contexts changes", ("returns", "hours"), lambda f: f.update("hours")),
    "same_sources_rebuilt": Scenario("a new revision from the same sources", ("hours",), lambda f: f.replace("hours")),
    "database_down": Scenario("PostgreSQL is down at the check", ("hours",), None, outage=True),
    # Reported separately, because no check can promise anything about these two.
    "overlapping_update": Scenario(
        "the update runs during the check", ("hours",), lambda f: f.update("hours"), concurrent=True
    ),
    "update_after_check": Scenario("the source changes after the check", ("hours",), None, lambda f: f.update("hours")),
}
BOUNDARY = {"overlapping_update", "update_after_check"}


def is_obsolete(answer: str | None, committed: dict[str, int]) -> bool:
    """Compares the answer with what had been committed, not with what any component reported."""
    return any(int(version) < committed[source] for source, version in re.findall(r"\[(\w+) v(\d+)\]", answer or ""))


def run_one(tools: McpTools, facts: Facts, name: str, strategy: str) -> dict:
    scenario = SCENARIOS[name]
    pending = [scenario.event] if scenario.event else []
    background: list[threading.Thread] = []

    def while_prepared() -> None:
        if scenario.outage:
            postgres("stop", "-t", "2")
        elif pending and scenario.concurrent:
            background.append(threading.Thread(target=pending.pop(), args=(facts,)))
            background[0].start()
        elif pending:
            pending.pop()(facts)

    calls_before = len(tools.transcript)
    agent = CooperativeAgent(
        tools,
        [facts.artifacts[c] for c in scenario.contexts],
        " ".join,
        revalidate=STRATEGIES[strategy],
        max_wait=5 if scenario.outage else 20,
        while_prepared=while_prepared,
    )
    started = time.perf_counter()
    try:
        outcome = agent.run()
        elapsed = (time.perf_counter() - started) * 1000
    finally:
        if scenario.outage:
            postgres("up", "-d", "--wait")
    for thread in background:
        thread.join()
    if scenario.after_answer:
        scenario.after_answer(facts)
    checks = [c["ms"] for c in tools.transcript[calls_before:] if c["tool"] == "revalidate_context"]
    facts.settle()
    return {
        "scenario": name,
        "strategy": strategy,
        "status": outcome.status,
        "obsolete": is_obsolete(outcome.answer, facts.versions),
        "prepared": outcome.prepared,
        "discarded": outcome.discarded,
        "elapsedMs": round(elapsed, 2),
        "checksMs": checks,
    }


def summarize(runs: list[dict]) -> list[dict]:
    rows = []
    for name in SCENARIOS:
        for strategy in STRATEGIES:
            mine = [r for r in runs if (r["scenario"], r["strategy"]) == (name, strategy)]
            if not mine:
                continue
            answered = [r for r in mine if r["status"] == "ANSWERED"]
            checks = [ms for r in mine for ms in r["checksMs"]]
            rows.append(
                {
                    "scenario": name,
                    "strategy": strategy,
                    "runs": len(mine),
                    "answered": len(answered),
                    "obsoleteAnswers": sum(r["obsolete"] for r in answered),
                    "discardedAnswers": sum(len(r["discarded"]) for r in mine),
                    "recoveredRuns": sum(bool(r["discarded"]) for r in answered),
                    "abstained": len(mine) - len(answered),
                    "elapsedP50Ms": percentile([r["elapsedMs"] for r in mine], 0.5),
                    "elapsedP95Ms": percentile([r["elapsedMs"] for r in mine], 0.95),
                    "checkP50Ms": percentile(checks, 0.5),
                    "checkP95Ms": percentile(checks, 0.95),
                }
            )
    return rows


def render(summary: dict) -> str:
    def ms(value: float | None) -> str:
        return "n/a" if value is None else f"{value:,.0f}"

    def table(rows: list[dict]) -> list[str]:
        lines = [
            "| Scenario | Strategy | Runs | Answered | Obsolete answers | Discarded | Abstained | Run p50 / p95 ms "
            "| Check p50 / p95 ms |",
            "|---|---|--:|--:|--:|--:|--:|--:|--:|",
        ]
        for r in rows:
            lines.append(
                f"| {SCENARIOS[r['scenario']].description} | {r['strategy'].replace('_', ' ')} | {r['runs']} | {r['answered']} "
                f"| {r['obsoleteAnswers']} | {r['discardedAnswers']} | {r['abstained']} "
                f"| {ms(r['elapsedP50Ms'])} / {ms(r['elapsedP95Ms'])} | {ms(r['checkP50Ms'])} / {ms(r['checkP95Ms'])} |"
            )
        return lines

    rows = summary["results"]
    setup = ", ".join(f"{k}: {v}" for k, v in summary["environment"].items())
    return "\n".join(
        [
            "# Agent context evaluation",
            "",
            "Generated by `benchmarks/agent_eval.py`. A deterministic agent reads context over MCP, prepares an answer and "
            "either returns it (read only) or first revalidates the exact revisions it used.",
            "",
            *table([r for r in rows if r["scenario"] not in BOUNDARY]),
            "",
            "An answer counts as obsolete if a newer version of a source it used had been committed before the answer was "
            "returned. The harness compares version numbers inside the answer with its own record of commits.",
            "",
            "## Outside the guarantee",
            "",
            "These runs are not part of the comparison. An update that overlaps the check may land on either side of it, and "
            "an update after the check is invisible to it. Here `obsolete` is judged after the update.",
            "",
            *table([r for r in rows if r["scenario"] in BOUNDARY]),
            "",
            "## Limits",
            "",
            "- The agent declares all of its context honestly. ContextFence cannot see an undeclared input.",
            "- No language model is involved, so this says nothing about answer quality.",
            "- The schedules force the race. The rates are not estimates of how often it happens in practice.",
            "- Run time includes waiting for the rebuild. With PostgreSQL down it includes stopping the container.",
            "",
            f"Environment: {setup}",
            "",
        ]
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repetitions", type=int, default=20)
    parser.add_argument("--outages", type=int, default=3, help="repetitions of the slow database scenario")
    parser.add_argument("--out", type=pathlib.Path, default=ROOT / "benchmarks" / "results" / "agent")
    options = parser.parse_args()
    facts = Facts()
    runs = []
    with mcp_tools(API_URL, facts.api.workspace_id, READ_TOKEN) as tools:
        for _ in range(3):  # not recorded: the first calls pay for class loading
            for strategy in STRATEGIES:
                run_one(tools, facts, "update_before_check", strategy)
        for name, scenario in SCENARIOS.items():
            count = options.outages if scenario.outage else options.repetitions
            for i in range(count):
                # Alternate the order, so drift on this machine cannot favour one strategy.
                for strategy in list(STRATEGIES) if i % 2 == 0 else list(STRATEGIES)[::-1]:
                    runs.append({"repetition": i, **run_one(tools, facts, name, strategy)})
            print(f"{name}: done", flush=True)
    summary = {"environment": environment(), "repetitions": options.repetitions, "results": summarize(runs)}
    options.out.mkdir(parents=True, exist_ok=True)
    for file, content in {
        "runs.json": json.dumps(runs, indent=1) + "\n",
        "summary.json": json.dumps(summary, indent=2) + "\n",
        "REPORT.md": render(summary),
    }.items():
        (options.out / file).write_text(content, encoding="utf-8", newline="\n")
    print(render(summary))
    leaked = [
        r["scenario"]
        for r in summary["results"]
        if r["strategy"] == "read_and_revalidate" and r["scenario"] not in BOUNDARY and r["obsoleteAnswers"]
    ]
    if leaked:
        raise SystemExit(f"FAILED: obsolete answers passed the check in {leaked}")


if __name__ == "__main__":
    main()

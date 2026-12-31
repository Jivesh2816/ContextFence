"""Rebuilds the reports and the README table from the recorded summaries, without measuring again."""

from __future__ import annotations

import json
import pathlib
import re

from report import one_decimal, write_report

ROOT = pathlib.Path(__file__).resolve().parent.parent


def agent_section(summary: dict) -> str:
    """Totals over the forced schedules. The two cases outside the guarantee are named, not averaged in."""
    rows = {(r["scenario"], r["strategy"]): r for r in summary["results"]}
    changed = ["update_before_check", "one_of_two_changes"]
    lines = ["<!-- agent:start -->",
             "An agent that reads over MCP, with a source change forced between its read and its answer:", "",
             "| Agent | Obsolete answers | Discarded and recovered | Answers with the database down | "
             "Added by the check, p50 / p95 |",
             "|---|---:|---:|---:|---:|"]  # fmt: skip
    for strategy, label in (("read_only", "Trusts its first read"), ("read_and_revalidate", "Revalidates before answering")):
        mine = [rows[(s, strategy)] for s in changed]
        down, calm = rows[("database_down", strategy)], rows[("no_update", strategy)]
        check = "none" if calm["checkP50Ms"] is None else f"{calm['checkP50Ms']:.0f} / {calm['checkP95Ms']:.0f} ms"
        lines.append(f"| {label} | {sum(r['obsoleteAnswers'] for r in mine)} of {sum(r['runs'] for r in mine)} | "
                     f"{sum(r['recoveredRuns'] for r in mine)} | {down['answered']} of {down['runs']} | {check} |")  # fmt: skip
    after = rows[("update_after_check", "read_and_revalidate")]
    during = rows[("overlapping_update", "read_and_revalidate")]
    gone = f"{after['obsoleteAnswers']} of {after['runs']}"
    lines += ["", f"**The remaining race:** a change right *after* the check still gets through ({gone} answers were obsolete), "
              f"and one *during* the check usually does ({during['obsoleteAnswers']} of {during['runs']}). "
              "[Report](benchmarks/results/agent/REPORT.md).", "<!-- agent:end -->"]  # fmt: skip
    return "\n".join(lines)


def main() -> None:
    table = ["| Graph | Strategy | Obsolete payloads | Reads answered with current data | Executions per update | Recovery p95 |",
             "|---|---|---:|---:|---:|---:|"]  # fmt: skip
    commits = set()
    for name in ("sparse", "dense"):
        folder = ROOT / "benchmarks" / "results" / name
        summary = json.loads((folder / "summary.json").read_text(encoding="utf-8"))
        write_report(summary, folder / "REPORT.md")
        commits.add(summary["environment"]["commit"])
        for s in summary["strategies"]:
            recovery = "n/a" if s["recoveryP95Ms"] is None else f"{s['recoveryP95Ms'] / 1000:.1f} s"
            table.append(f"| [{name}](benchmarks/results/{name}/REPORT.md) | {s['label']} | "
                         f"{s['obsolete']:,} of {s['eligible']:,} ({s['obsoleteRate'] * 100:.1f}%) | "
                         f"{s['currentAvailability'] * 100:.1f}% | "
                         f"{one_decimal(s['executionsPerUpdate'])} | {recovery} |")  # fmt: skip
    table += ["", f"One laptop, 100 artifacts, simulated 20 ms processor, commit {', '.join(sorted(commits))}."]
    # The loop ends with the dense graph, where selective rebuild has the least to offer.
    dense = {s["id"]: s for s in summary["strategies"]}
    mine = dense["selective"]
    ttl, everything = (dense[k]["executionsPerUpdate"] for k in ("ttl", "global"))
    # Always shown, whichever strategy happens to run the processor most: a limitation must not depend on the outcome.
    blocked = mine["blockedStale"] / mine["reads"] * 100
    table += ["", f"**The dense graph is the unfavourable case.** One update affects {mine['affectedPerUpdate']:.0f} of 100 "
              "artifacts there, so rebuilding selectively saves little or nothing: "
              f"{one_decimal(mine['executionsPerUpdate'])} processor runs per update, against {one_decimal(everything)} for "
              f"rebuilding everything and {one_decimal(ttl)} for the TTL cache. ContextFence also blocks {blocked:.0f}% of reads "
              "until the rebuilds finish."]  # fmt: skip
    agent = json.loads((ROOT / "benchmarks" / "results" / "agent" / "summary.json").read_text(encoding="utf-8"))
    readme = ROOT / "README.md"
    text = readme.read_text(encoding="utf-8")
    body = "<!-- results:start -->\n" + "\n".join(table) + "\n<!-- results:end -->"
    text = re.sub(r"<!-- results:start -->.*<!-- results:end -->", lambda _: body, text, flags=re.S)
    text = re.sub(r"<!-- agent:start -->.*<!-- agent:end -->", lambda _: agent_section(agent), text, flags=re.S)
    readme.write_text(text, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()

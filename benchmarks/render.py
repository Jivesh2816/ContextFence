"""Rebuilds the reports and the README table from the recorded summaries, without measuring again."""

from __future__ import annotations

import json
import pathlib
import re

from report import write_report

ROOT = pathlib.Path(__file__).resolve().parent.parent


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
                         f"{s['currentAvailability'] * 100:.1f}% | {s['executionsPerUpdate']:.1f} | {recovery} |")  # fmt: skip
    table += ["", f"One laptop, 100 artifacts, simulated 20 ms processor, commit {', '.join(sorted(commits))}."]
    readme = ROOT / "README.md"
    text = readme.read_text(encoding="utf-8")
    body = "<!-- results:start -->\n" + "\n".join(table) + "\n<!-- results:end -->"
    text = re.sub(r"<!-- results:start -->.*<!-- results:end -->", lambda _: body, text, flags=re.S)
    readme.write_text(text, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()

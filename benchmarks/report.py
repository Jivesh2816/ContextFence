"""Turns a summary into Markdown. Every number comes from the measured summary."""

from __future__ import annotations

import pathlib


def one_decimal(value: float) -> str:
    """Rounds halves up, like the console. Python alone would turn 24.25 into 24.2."""
    return f"{value + 1e-9:.1f}"


def _ms(value: float | None) -> str:
    return "n/a" if value is None else f"{value:,.0f}" if value >= 100 else f"{value:.1f}"


def _pct(value: float | None) -> str:
    return "n/a" if value is None else f"{value * 100:.1f}%"


def write_report(summary: dict, path: pathlib.Path) -> None:
    p, e = summary["profile"], summary["environment"]
    strategies = summary["strategies"]
    by_id = {s["id"]: s for s in strategies}
    ratio = by_id["global"]["executionsPerUpdate"] / by_id["selective"]["executionsPerUpdate"]
    lines = [
        f"# Benchmark: {p['name']} graph",
        "",
        f"Generated {summary['generatedAt']} from commit `{e['commit']}`. "
        f"Do not edit; rerun `./scripts/run-benchmark.sh {p['name']}`.",
        "",
        "## Results",
        "",
        "| | " + " | ".join(s["label"] for s in strategies) + " |",
        "|---|" + "---:|" * len(strategies),
    ]

    def row(name: str, cell) -> None:
        lines.append(f"| {name} | " + " | ".join(cell(s) for s in strategies) + " |")

    row("Obsolete payloads / eligible payloads", lambda s: f"{s['obsolete']:,} / {s['eligible']:,} ({_pct(s['obsoleteRate'])})")
    row("Reads answered with current data", lambda s: _pct(s["currentAvailability"]))
    row("  range over repetitions", lambda s: "–".join(_pct(v) for v in s["currentAvailabilityRange"]))
    row("Reads blocked as stale", lambda s: f"{s['blockedStale']:,} of {s['reads']:,}")
    row("Missing or unavailable", lambda s: f"{s['missing'] + s['unavailable']:,}")
    requested = {"ttl": None, "global": p["artifacts"], "selective": by_id["selective"]["affectedPerUpdate"]}
    row("Rebuilds requested per update", lambda s: "n/a" if requested[s["id"]] is None else f"{requested[s['id']]:.1f}")
    row("Processor executions per update", lambda s: one_decimal(s["executionsPerUpdate"]))
    row("Commit to all affected fresh, p50 ms", lambda s: _ms(s["recoveryP50Ms"]))
    row("Commit to all affected fresh, p95 ms", lambda s: _ms(s["recoveryP95Ms"]))
    row("Late results rejected", lambda s: f"{s['rejected']:.0f}")
    row("Publications per second", lambda s: f"{s['publicationsPerSecond']:.1f}")
    lines += [
        "",
        f"An update affected {by_id['selective']['affectedPerUpdate']:.1f} of {p['artifacts']} artifacts on average. "
        f"Rebuilding everything ran the processor {ratio:.1f} times as often as selective rebuild.",
        "",
        "Executions can be lower than requests: a job whose generation is already outdated when a worker picks it up is "
        "dropped without running. A strategy that falls behind therefore *looks* cheaper per update while its artifacts "
        "stay blocked for longer. Read the execution row together with recovery and availability.",
        "",
        "## Guarded read latency",
        "",
        "Sequential HTTP requests for fresh artifacts, measured in the Python client.",
        "",
        "| Cache state | Samples | p50 ms | p95 ms | p99 ms |",
        "|---|---:|---:|---:|---:|",
    ]
    names = {"warm": "Redis warm", "cold": "Redis emptied before each round", "redisDown": "Redis stopped"}
    lines += [f"| {names[r['mode']]} | {r['samples']:,} | {r['p50Ms']} | {r['p95Ms']} | {r['p99Ms']} |"
              for r in summary["guardedReadLatency"]]  # fmt: skip
    lines += [
        "",
        "## Setup",
        "",
        f"- {p['sources']} sources, {p['artifacts']} artifacts in {len(p['levels'])} levels, seed {p['seed']}, "
        f"{p['repetitions']} repetitions with rotated order and a new workspace each",
        f"- {p['updates']} source updates per run, one every {p['update_interval_s']} s; {p['readers']} readers, "
        f"{p['think_time_s'] * 1000:.0f} ms pause between reads",
        f"- One unrecorded warm-up run before the first measurement\n"
        f"- {p['executor_threads']} executor threads, {p['processing_ms']} ms simulated cost per processor execution",
        f"- TTL baseline: {p['ttl_s']:.0f} s time to live",
        f"- {e['cpu']}, {e['hostLogicalCpus']} logical CPUs, {e['hostOs']}; Docker {e['dockerVersion']} with "
        f"{e['dockerCpus']} CPUs and {e['dockerMemoryGiB']} GiB",
        "",
        "## How to read this",
        "",
        "- A payload is *obsolete* if it contains an older source version than one whose update was acknowledged before "
        "the read started. The check reads the payload text itself, not the reported metadata.",
        "- Payloads returned while a relevant update was in flight are ambiguous and excluded from that rate: "
        + ", ".join(f"{s['excludedOverlapping']} ({s['id']})" for s in strategies) + ".",
        "- Blocked reads are the price of the guarantee. They are counted against availability, not hidden.",
        "- Recovery is measured by polling every 50 ms. An overlapping later update extends it.",
        "- The TTL baseline runs inside the benchmark process. Its latency is not comparable, and it cannot know when it "
        "is fresh, so recovery is n/a.",
        "- One laptop, synthetic data, a simulated processor. This compares strategies; it does not predict production.",
        "",
    ]  # fmt: skip
    path.write_text("\n".join(lines), encoding="utf-8")

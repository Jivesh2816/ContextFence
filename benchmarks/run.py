"""Runs the benchmark and writes raw reads, per-run results, a summary and a Markdown report.

./scripts/run-benchmark.sh [sparse|dense|smoke]   starts an isolated stack and calls this.
"""

from __future__ import annotations

import argparse
import csv
import gzip
import json
import math
import os
import pathlib
import platform
import random
import statistics
import subprocess
import threading
import time
from dataclasses import replace
from datetime import UTC, datetime

from report import write_report
from strategies import STRATEGIES, Service, TtlCache
from workload import PROFILES, Profile, Workload, generate, versions_in

ROOT = pathlib.Path(__file__).resolve().parent.parent


def percentile(values: list[float], q: float) -> float | None:
    """Nearest-rank percentile, always an observed value."""
    if not values:
        return None
    ordered = sorted(values)
    return ordered[max(0, math.ceil(q * len(ordered)) - 1)]


class GroundTruth:
    """What a correct reader must see, from the client's point of view."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._updates: list[tuple[str, int, float, float]] = []  # source, version, sent, acknowledged
        self._sending: dict[str, float] = {}

    def begin(self, source: str) -> float:
        with self._lock:
            self._sending[source] = time.monotonic()
            return self._sending[source]

    def finish(self, source: str, version: int, sent: float) -> float:
        with self._lock:
            now = time.monotonic()
            del self._sending[source]
            self._updates.append((source, version, sent, now))
            return now

    def judge(self, leaves: frozenset[str], started: float, ended: float, text: str) -> str:
        """'ok', 'obsolete', or 'overlap' when a relevant update was in flight during the read."""
        with self._lock:
            if any(s in leaves and sent <= ended for s, sent in self._sending.items()):
                return "overlap"
            required: dict[str, int] = {}
            for source, version, sent, acknowledged in self._updates:
                if source not in leaves:
                    continue
                if acknowledged >= started and sent <= ended:
                    return "overlap"
                if acknowledged < started:
                    required[source] = max(version, required.get(source, 0))
        seen = versions_in(text)
        return "ok" if all(seen.get(s, 0) >= v for s, v in required.items()) else "obsolete"


def run_once(kind, profile: Profile, workload: Workload, repetition: int, options: dict) -> tuple[dict, list[tuple]]:
    system = kind(profile, workload, **options)
    try:
        system.warm_up()
        if isinstance(system, Service):
            system.quiesce()
        before = system.counters()
        truth = GroundTruth()
        stop = threading.Event()
        rows: list[tuple] = []
        failures: list[BaseException] = []
        slugs = [a.slug for a in workload.artifacts]
        origin = time.monotonic()

        def guarded(target):
            def body(*args):
                try:
                    target(*args)
                except BaseException as e:  # a dead thread must fail the run, not shrink the sample
                    failures.append(e)
                    stop.set()

            return body

        def read_loop(index: int) -> None:
            rng = random.Random(profile.seed + 7919 * (index + 1) + repetition)
            read = system.reader()
            while not stop.is_set():
                slug = rng.choice(slugs)
                started = time.monotonic()
                result = read(slug)
                ended = time.monotonic()
                verdict = (
                    truth.judge(workload.leaves[slug], started, ended, result.text) if result.text is not None else ""
                )
                rows.append((repetition, kind.id, round(started - origin, 4), slug, result.outcome, verdict,
                             round((ended - started) * 1000, 3)))  # fmt: skip
                time.sleep(profile.think_time_s)

        recoveries: list[float] = []
        watchers: list[threading.Thread] = []

        def watch(affected: frozenset[str], committed: float) -> None:
            while not system.all_fresh(affected):
                if time.monotonic() - committed > 60:
                    raise RuntimeError("affected artifacts did not become fresh")
                time.sleep(0.05)
            recoveries.append((time.monotonic() - committed) * 1000)

        readers = [threading.Thread(target=guarded(read_loop), args=(i,)) for i in range(profile.readers)]
        for thread in readers:
            thread.start()
        versions = dict.fromkeys(workload.sources, 1)
        for i, source in enumerate(workload.updates):
            stop.wait(max(0.0, origin + (i + 0.5) * profile.update_interval_s - time.monotonic()))
            versions[source] += 1
            sent = truth.begin(source)
            system.update(source, versions[source])
            committed = truth.finish(source, versions[source], sent)
            if not isinstance(system, TtlCache):
                watcher = threading.Thread(target=guarded(watch), args=(workload.affected_by(source), committed))
                watcher.start()
                watchers.append(watcher)
        stop.wait(max(0.0, origin + profile.updates * profile.update_interval_s - time.monotonic()))
        stop.set()
        window = time.monotonic() - origin
        for thread in (*readers, *watchers):
            thread.join()
        if failures:
            raise failures[0]
        if isinstance(system, Service):
            system.quiesce()
        after = system.counters()
    finally:
        system.close()

    outcomes = [r[4] for r in rows]
    judged = [r[5] for r in rows if r[5]]
    result = {
        "strategy": kind.id,
        "repetition": repetition,
        "windowSeconds": round(window, 2),
        "reads": len(rows),
        "returned": outcomes.count("fresh"),
        "blockedStale": outcomes.count("stale"),
        "missing": outcomes.count("missing"),
        "unavailable": outcomes.count("unavailable"),
        "eligible": sum(v != "overlap" for v in judged),
        "obsolete": judged.count("obsolete"),
        "excludedOverlapping": judged.count("overlap"),
        "updates": len(workload.updates),
        "affectedArtifacts": sum(len(workload.affected_by(s)) for s in workload.updates),
        **{k: after[k] - before[k] for k in before},
        "recoveryMs": [round(r, 1) for r in recoveries],
        "readMs": {q: percentile([r[6] for r in rows], p) for q, p in (("p50", 0.5), ("p95", 0.95), ("p99", 0.99))},
    }
    return result, rows


def summarize(runs: list[dict], rows: list[tuple]) -> list[dict]:
    summary = []
    for kind in STRATEGIES:
        mine = [r for r in runs if r["strategy"] == kind.id]
        total = {k: sum(r[k] for r in mine) for k in (
            "reads", "returned", "blockedStale", "missing", "unavailable", "eligible", "obsolete",
            "excludedOverlapping", "updates", "affectedArtifacts", "executions", "publications", "rejected")}  # fmt: skip
        latencies = [r[6] for r in rows if r[1] == kind.id]
        recoveries = [ms for r in mine for ms in r["recoveryMs"]]
        correct = [(r["returned"] - r["obsolete"]) / r["reads"] for r in mine]
        summary.append({
            "id": kind.id,
            "label": kind.label,
            **total,
            "obsoleteRate": total["obsolete"] / total["eligible"] if total["eligible"] else None,
            "currentAvailability": (total["returned"] - total["obsolete"]) / total["reads"],
            "currentAvailabilityRange": [min(correct), max(correct)],
            "executionsPerUpdate": total["executions"] / total["updates"],
            "executionsPerUpdateRange": [min(r["executions"] / r["updates"] for r in mine),
                                         max(r["executions"] / r["updates"] for r in mine)],
            "affectedPerUpdate": total["affectedArtifacts"] / total["updates"],
            "publicationsPerSecond": statistics.mean(r["publications"] / r["windowSeconds"] for r in mine),
            "recoveryP50Ms": percentile(recoveries, 0.5),
            "recoveryP95Ms": percentile(recoveries, 0.95),
            "recoverySamples": len(recoveries),
            "readP50Ms": percentile(latencies, 0.5),
            "readP95Ms": percentile(latencies, 0.95),
            "readP99Ms": percentile(latencies, 0.99),
        })  # fmt: skip
    return summary


def cache_latency(profile: Profile, options: dict, samples: int) -> list[dict]:
    """Sequential guarded reads of fresh artifacts: warm cache, cold cache, Redis stopped."""
    workload = generate(profile, 0)
    system = Service(profile, workload, **options)
    results = []
    try:
        system.warm_up()
        system.quiesce()
        read = system.reader()
        slugs = [a.slug for a in workload.artifacts]

        def measure(mode: str, before_round=lambda: None) -> None:
            timings: list[float] = []
            while len(timings) < samples:
                before_round()
                for slug in slugs:
                    started = time.perf_counter()
                    outcome = read(slug).outcome
                    timings.append((time.perf_counter() - started) * 1000)
                    if outcome != "fresh":
                        raise RuntimeError(f"{mode}: expected a fresh read, got {outcome}")
            results.append({"mode": mode, "samples": len(timings), **{
                f"{name}Ms": round(percentile(timings, q), 2) for name, q in (("p50", 0.5), ("p95", 0.95), ("p99", 0.99))
            }})  # fmt: skip

        measure("warm")
        measure("cold", lambda: compose("exec", "-T", "redis", "redis-cli", "flushall"))
        compose("stop", "redis")
        try:
            measure("redisDown")
        finally:
            compose("start", "redis")
    finally:
        system.close()
    return results


def compose(*args: str) -> str:
    done = subprocess.run(["docker", "compose", *args], cwd=ROOT, capture_output=True, text=True, timeout=120)
    if done.returncode:
        raise RuntimeError(done.stderr)
    return done.stdout


def environment() -> dict:
    info = json.loads(subprocess.run(["docker", "info", "--format", "{{json .}}"], capture_output=True, text=True,
                                     check=True).stdout)  # fmt: skip
    commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True, text=True).stdout
    dirty = subprocess.run(["git", "status", "--porcelain", "--", "backend", "sdk", "benchmarks/*.py"],
                           cwd=ROOT, capture_output=True, text=True).stdout  # fmt: skip
    return {
        "cpu": platform.processor(),
        "hostLogicalCpus": os.cpu_count(),
        "hostOs": f"{platform.system()} {platform.release()}",
        "dockerCpus": info["NCPU"],
        "dockerMemoryGiB": round(info["MemTotal"] / 2**30, 1),
        "dockerVersion": info["ServerVersion"],
        "python": platform.python_version(),
        "commit": commit.strip() + ("+uncommitted" if dirty.strip() else ""),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("profiles", metavar="profile", nargs="*", default=["sparse"], help=", ".join(PROFILES))
    parser.add_argument("--api", default="http://127.0.0.1:18080")
    parser.add_argument("--worker", default="http://127.0.0.1:18081")
    parser.add_argument("--token", default=os.environ.get("CONTEXTFENCE_ADMIN_TOKEN", "local-demo-admin"))
    parser.add_argument("--out", type=pathlib.Path)
    args = parser.parse_args()
    unknown = set(args.profiles) - set(PROFILES)
    if unknown:
        parser.error(f"unknown profile {', '.join(unknown)}")
    options = {"api": args.api, "worker": args.worker, "token": args.token}

    print("warming up (not recorded)", flush=True)
    warm = replace(PROFILES["sparse"], updates=4, update_interval_s=1.0, think_time_s=0.0)
    run_once(Service, warm, generate(warm, 0), 0, options)
    for name in args.profiles:
        measure_profile(PROFILES[name], options, (args.out or ROOT / "benchmarks" / "results") / name)


def measure_profile(profile: Profile, options: dict, out: pathlib.Path) -> None:
    runs: list[dict] = []
    rows: list[tuple] = []
    for repetition in range(1, profile.repetitions + 1):
        workload = generate(profile, repetition)
        # Rotate the order so that no strategy always runs on the coldest or the busiest system.
        order = [STRATEGIES[(i + repetition) % len(STRATEGIES)] for i in range(len(STRATEGIES))]
        for kind in order:
            result, raw = run_once(kind, profile, workload, repetition, options)
            runs.append(result)
            rows.extend(raw)
            print(f"{profile.name} {repetition}/{profile.repetitions} {kind.id:<10} reads={result['reads']:<5} "
                  f"obsolete={result['obsolete']:<4} blocked={result['blockedStale']:<4} "
                  f"executions={result['executions']:.0f}", flush=True)  # fmt: skip
    latency = cache_latency(profile, options, samples=1000 if profile.name != "smoke" else 100)

    summary = {
        "generatedAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "profile": profile.to_json(),
        "environment": environment(),
        "strategies": summarize(runs, rows),
        "guardedReadLatency": latency,
    }
    out.mkdir(parents=True, exist_ok=True)
    (out / "summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    (out / "runs.json").write_text(json.dumps(runs, indent=2) + "\n", encoding="utf-8")
    with gzip.open(out / "reads.csv.gz", "wt", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(["repetition", "strategy", "startedAtSeconds", "artifact", "outcome", "verdict", "latencyMs"])
        writer.writerows(rows)
    write_report(summary, out / "REPORT.md")
    print(f"wrote {out}")

    guarded_failures = [s["id"] for s in summary["strategies"] if s["id"] != "ttl" and s["obsolete"]]
    if guarded_failures:
        raise SystemExit(f"FAILED: guarded strategies returned obsolete payloads: {guarded_failures}")


if __name__ == "__main__":
    main()

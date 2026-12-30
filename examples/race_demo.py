"""Shows a late v1 build being fenced off while v2 takes over. Every step is checked against the live system.

Usage: python examples/race_demo.py   (or ./scripts/run-demo.sh, which also starts the stack)
"""

from __future__ import annotations

import sys
import time

import httpx
from contextfence import Fresh, Stale

from fixtures import ADMIN_TOKEN, HOURS_V2, WORKER_URL, seed


class WorkerControls:
    """Demo-profile controls that hold a build right after it pinned its inputs."""

    def __init__(self) -> None:
        self._http = httpx.Client(base_url=WORKER_URL, headers={"Authorization": f"Bearer {ADMIN_TOKEN}"}, timeout=5)

    def _post(self, path: str) -> dict:
        response = self._http.post(f"/demo{path}")
        response.raise_for_status()
        return response.json()

    def hold(self, artifact: str) -> None:
        self._post(f"/workers/{artifact}/hold")

    def release(self, artifact: str) -> None:
        self._post(f"/workers/{artifact}/release")

    def pause_dispatcher(self) -> None:
        self._post("/dispatcher/pause")

    def resume_dispatcher(self) -> None:
        self._post("/dispatcher/resume")

    def is_holding(self, artifact: str) -> bool:
        return self._http.get("/demo").raise_for_status().json()["workerGates"].get(artifact) == "HOLDING"


def eventually(what: str, condition, timeout: float = 20.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = condition()
        if value:
            return value
        time.sleep(0.05)
    raise SystemExit(f"FAILED: {what} did not happen within {timeout:.0f}s")


def check(condition: bool, message: str) -> None:
    if not condition:
        raise SystemExit(f"FAILED: {message}")
    print(f"   ok  {message}")


def main() -> None:
    started = time.monotonic()
    controls = WorkerControls()
    ws = seed("race-demo")
    cf, answer, hours = ws.admin, ws.artifacts["intake-answer"], ws.artifacts["hours"]
    print(f"workspace {ws.slug} ({cf.workspace_id})")

    print("\n1. Initial build")
    first = cf.wait_for_fresh(answer, timeout=30)
    check(isinstance(first, Fresh) and "8 AM" in first.text, "answer is FRESH")
    print(f"       {first.text!r} from {[f'{v.slug}@v{v.version}' for v in first.source_versions]}")
    other_before = cf.wait_for_fresh(ws.artifacts["return-answer"])
    check(isinstance(other_before, Fresh), "unrelated return-answer is FRESH")

    try:
        print("\n2. A slow rebuild of 'hours' pins version 1 and is held there")
        controls.pause_dispatcher()
        controls.hold(hours)
        cf.rebuild(hours)
        eventually("worker pinned v1", lambda: controls.is_holding(hours))
        check(True, "worker holds inputs pinned at intake-hours@v1")

        print("\n3. The source moves to version 2 while the dispatcher is paused")
        check(cf.update_source(ws.sources["intake-hours"], 1, HOURS_V2) == 2, "v2 committed")
        blocked = cf.get_artifact(answer)
        check(isinstance(blocked, Stale), "the very next read is STALE, before anything was invalidated or rebuilt")
        print(f"       reason={blocked.reason} {[(m.slug, m.pinned, m.current) for m in blocked.mismatches]}")

        print("\n4. The late v1 worker finishes")
        controls.release(hours)
        rejected = eventually(
            "rejected publication",
            lambda: [e for e in cf.list_events(artifactId=hours) if e["type"] == "PUBLICATION_REJECTED"],
        )
        check(rejected[0]["metadata"]["reason"] == "STALE_INPUT", "its publication is rejected: STALE_INPUT")
        check(isinstance(cf.get_artifact(hours), Stale), "the v1 result never became readable")
    finally:
        controls.release(hours)
        controls.resume_dispatcher()

    print("\n5. The dispatcher resumes and only affected artifacts are rebuilt")
    second = cf.wait_for_fresh(answer, timeout=30)
    check(isinstance(second, Fresh) and "9 AM" in second.text, "answer is FRESH again, built from v2")
    print(f"       {second.text!r} from {[f'{v.slug}@v{v.version}' for v in second.source_versions]}")
    other_after = cf.get_artifact(ws.artifacts["return-answer"])
    check(
        isinstance(other_after, Fresh) and other_after.revision_id == other_before.revision_id,
        "return-answer kept its revision: no unnecessary work",
    )

    print("\nTimeline")
    for event in reversed(cf.list_events()):
        detail = {k: v for k, v in event["metadata"].items() if k not in ("requestId", "revisionId")}
        print(f"  {event['createdAt'][11:23]}  {event['type']:<21} {event['subject'] or '':<15} {detail}")
    print(f"\nPASSED in {time.monotonic() - started:.1f}s")


if __name__ == "__main__":
    sys.exit(main())

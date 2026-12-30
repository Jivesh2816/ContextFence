"""The three systems under test, behind one small interface."""

from __future__ import annotations

import re
import threading
import time
from dataclasses import dataclass

import httpx
from contextfence import ContextFenceAdmin, ContextFenceClient, Fresh, Missing, Stale

from workload import Profile, Workload, source_text


@dataclass(frozen=True)
class Read:
    outcome: str  # fresh, stale (blocked), missing, unavailable
    text: str | None


class TtlCache:
    """Baseline 1: a plain time-to-live cache in front of the same recipes, with no notion of versions.

    It runs inside the benchmark process, so its read latency is not comparable with the HTTP service.
    """

    id, label = "ttl", "TTL cache, unguarded"

    def __init__(self, profile: Profile, workload: Workload, **_: object) -> None:
        self._profile = profile
        self._artifacts = {a.slug: a for a in workload.artifacts}
        self._sources = {s: 1 for s in workload.sources}
        self._cache: dict[str, tuple[str, float]] = {}
        self._locks = {slug: threading.Lock() for slug in self._artifacts}
        self._workers = threading.Semaphore(profile.executor_threads)
        self._count_lock = threading.Lock()
        self._executions = 0

    def warm_up(self) -> None:
        for slug in self._artifacts:
            self._get(slug)

    def reader(self):
        return lambda slug: Read("fresh", self._get(slug))

    def _get(self, slug: str) -> str:
        with self._locks[slug]:  # one recomputation at a time per artifact; parents are always other artifacts
            text, expires = self._cache.get(slug, ("", 0.0))
            if time.monotonic() < expires:
                return text
            artifact = self._artifacts[slug]
            inputs = [source_text(s, self._sources[s]) for s in artifact.sources]
            inputs += [self._get(p) for p in artifact.parents]
            with self._workers:
                time.sleep(self._profile.processing_ms / 1000)
            with self._count_lock:
                self._executions += 1
            text = " ".join(inputs)
            self._cache[slug] = (text, time.monotonic() + self._profile.ttl_s)
            return text

    def update(self, source: str, version: int) -> None:
        self._sources[source] = version

    def all_fresh(self, slugs: frozenset[str]) -> bool | None:
        return None  # it cannot tell

    def counters(self) -> dict[str, float]:
        return {"executions": self._executions, "publications": self._executions, "rejected": 0}

    def close(self) -> None:
        pass


class Service:
    """ContextFence over HTTP. The two variants differ only in which artifacts a change schedules."""

    scope = "AFFECTED"
    id, label = "selective", "ContextFence, selective rebuild"

    def __init__(self, profile: Profile, workload: Workload, *, api: str, worker: str, token: str) -> None:
        self._api, self._token = api, token
        self._worker = httpx.Client(base_url=worker, headers={"Authorization": f"Bearer {token}"}, timeout=10)
        self._worker.post(f"/demo/dispatcher/scope/{self.scope}").raise_for_status()
        self._admin = ContextFenceAdmin.create_workspace(api, f"bench-{time.time_ns():x}"[:60], token, timeout=10)
        self._ids = {s: self._admin.create_source(s, source_text(s, 1)) for s in workload.sources}
        self._artifact_ids: dict[str, str] = {}
        for a in workload.artifacts:
            template = " ".join("{{" + name + "}}" for name in (*a.sources, *a.parents))
            self._artifact_ids[a.slug] = self._admin.register_artifact(
                a.slug,
                "TEMPLATE",
                {"template": template},
                sources=[self._ids[s] for s in a.sources],
                artifacts=[self._artifact_ids[p] for p in a.parents],
            )
        self._clients: list[ContextFenceClient] = []

    def warm_up(self) -> None:
        deadline = time.monotonic() + 60
        while not self.all_fresh(frozenset(self._artifact_ids)):
            if time.monotonic() > deadline:
                raise RuntimeError("initial build did not finish")
            time.sleep(0.1)
        read = self.reader()
        for slug in self._artifact_ids:
            read(slug)

    def reader(self):
        client = ContextFenceClient(self._api, self._admin.workspace_id, self._token, timeout=10)
        self._clients.append(client)

        def read(slug: str) -> Read:
            result = client.get_artifact(self._artifact_ids[slug])
            match result:
                case Fresh():
                    return Read("fresh", result.text)
                case Stale():
                    return Read("stale", None)
                case Missing():
                    return Read("missing", None)
            return Read("unavailable", None)

        return read

    def update(self, source: str, version: int) -> None:
        self._admin.update_source(self._ids[source], version - 1, source_text(source, version))

    def all_fresh(self, slugs: frozenset[str]) -> bool | None:
        return all(a["status"] == "FRESH" for a in self._admin.list_artifacts() if a["slug"] in slugs)

    def counters(self) -> dict[str, float]:
        text = self._worker.get("/actuator/prometheus").raise_for_status().text
        executions = re.search(r"^contextfence_processor_duration_seconds_count(?:{.*})? (\S+)", text, re.M)
        state = self._admin.metrics_summary()["state"]
        return {
            "executions": float(executions.group(1)) if executions else 0.0,
            "publications": state["publishedRevisions"],
            "rejected": state["rejectedPublications"],
        }

    def quiesce(self) -> None:
        """Waits for unfinished work, so that one run cannot slow down the next."""
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            state = self._admin.metrics_summary()["state"]
            if not (state["queuedJobs"] or state["runningJobs"] or state["waitingJobs"] or state["undispatchedEvents"]):
                return
            time.sleep(0.1)
        raise RuntimeError("queue did not drain")

    def close(self) -> None:
        for client in (*self._clients, self._admin):
            client.close()
        self._worker.close()


class GlobalRebuild(Service):
    """Baseline 2: the same guards, but every artifact is rebuilt after every change."""

    scope = "WORKSPACE"
    id, label = "global", "Guarded, rebuild everything"


STRATEGIES = (TtlCache, GlobalRebuild, Service)

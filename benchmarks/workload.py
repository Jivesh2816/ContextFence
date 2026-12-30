"""Seeded dependency graphs and schedules. The same seed gives every strategy the same work."""

from __future__ import annotations

import random
import re
from dataclasses import asdict, dataclass

VERSION = re.compile(r"(src-\d+)=v(\d+)")


@dataclass(frozen=True)
class Profile:
    name: str
    sources: int
    levels: tuple[int, ...]  # artifacts per level
    inputs: tuple[int, int]  # min and max inputs per artifact
    updates: int
    update_interval_s: float
    readers: int
    think_time_s: float
    processing_ms: int
    executor_threads: int
    ttl_s: float
    repetitions: int
    seed: int = 20261230

    def to_json(self) -> dict:
        return {**asdict(self), "artifacts": sum(self.levels)}


_BASE = dict(sources=20, levels=(50, 35, 15), updates=8, update_interval_s=1.5, readers=4, think_time_s=0.02,
             processing_ms=20, executor_threads=2, ttl_s=5.0, repetitions=3)  # fmt: skip
PROFILES = {
    "sparse": Profile("sparse", inputs=(1, 2), **_BASE),
    "dense": Profile("dense", inputs=(3, 5), **_BASE),
    "smoke": Profile("smoke", inputs=(1, 2), **{**_BASE, "sources": 5, "levels": (6, 3, 1), "updates": 3,
                     "update_interval_s": 0.7, "repetitions": 1}),  # fmt: skip
}


@dataclass(frozen=True)
class Artifact:
    slug: str
    sources: tuple[str, ...]
    parents: tuple[str, ...]


@dataclass(frozen=True)
class Workload:
    artifacts: tuple[Artifact, ...]  # parents always come first
    leaves: dict[str, frozenset[str]]
    sources: tuple[str, ...]
    updates: tuple[str, ...]

    def affected_by(self, source: str) -> frozenset[str]:
        return frozenset(slug for slug, leaves in self.leaves.items() if source in leaves)


def source_text(slug: str, version: int) -> str:
    """Payloads spell out the versions they came from, so content is checked and not just metadata."""
    return f"{slug}=v{version}"


def versions_in(text: str) -> dict[str, int]:
    """Oldest version of each source mentioned in a payload."""
    found: dict[str, int] = {}
    for slug, version in VERSION.findall(text):
        found[slug] = min(int(version), found.get(slug, 1 << 60))
    return found


def generate(profile: Profile, repetition: int) -> Workload:
    rng = random.Random(profile.seed * 1000 + repetition)
    sources = tuple(f"src-{i:02d}" for i in range(profile.sources))
    artifacts: list[Artifact] = []
    leaves: dict[str, frozenset[str]] = {}
    previous: list[str] = []
    for level, size in enumerate(profile.levels):
        current = []
        for i in range(size):
            slug = f"art-{level}-{i:02d}"
            pool = sources if level == 0 else previous
            # Mostly the minimum; one in four artifacts gets more inputs.
            low, high = profile.inputs
            count = min(len(pool), rng.randint(low, high) if rng.random() < 0.25 else low)
            chosen = tuple(sorted(rng.sample(list(pool), count)))
            artifact = Artifact(slug, chosen, ()) if level == 0 else Artifact(slug, (), chosen)
            artifacts.append(artifact)
            leaves[slug] = frozenset(artifact.sources).union(*(leaves[p] for p in artifact.parents))
            current.append(slug)
        previous = current
    used = sorted(frozenset().union(*leaves.values()))
    updates = tuple(rng.choice(used) for _ in range(profile.updates))
    return Workload(tuple(artifacts), leaves, sources, updates)

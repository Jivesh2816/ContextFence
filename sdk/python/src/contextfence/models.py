from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True, slots=True)
class RevisionHandle:
    """Names the exact revision that was used. It is an identifier, not a permission or a freshness lease."""

    artifact_id: str
    revision_id: str


@dataclass(frozen=True, slots=True)
class SourceVersion:
    source_id: str
    slug: str
    version: int


@dataclass(frozen=True, slots=True)
class Mismatch:
    source_id: str
    slug: str
    pinned: int | None
    current: int


@dataclass(frozen=True, slots=True)
class Fresh:
    """The only result that carries content."""

    artifact_id: str
    revision_id: str
    generation: int
    payload: dict[str, Any]
    source_versions: tuple[SourceVersion, ...]
    validated_at: str

    @property
    def text(self) -> str:
        return self.payload["text"]

    @property
    def handle(self) -> RevisionHandle:
        return RevisionHandle(self.artifact_id, self.revision_id)


@dataclass(frozen=True, slots=True)
class Stale:
    artifact_id: str
    reason: str
    rebuilding: bool
    mismatches: tuple[Mismatch, ...] = ()


@dataclass(frozen=True, slots=True)
class Missing:
    artifact_id: str
    rebuilding: bool


@dataclass(frozen=True, slots=True)
class Unavailable:
    """Freshness could not be established. Treat it like stale, never like fresh."""

    artifact_id: str | None
    reason: str


@dataclass(frozen=True, slots=True)
class Valid:
    """Every held revision was current in one database snapshot. That moment is over: this is not a lease."""

    checked: int
    validated_at: str


@dataclass(frozen=True, slots=True)
class InvalidContext:
    handle: RevisionHandle
    reason: str


@dataclass(frozen=True, slots=True)
class StaleContext:
    """At least one held revision is no longer current. Discard everything prepared from this set."""

    reason: str
    invalid: tuple[InvalidContext, ...]


ArtifactResult = Fresh | Stale | Missing | Unavailable
ContextResult = Valid | StaleContext | Unavailable

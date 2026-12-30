"""Client for ContextFence. Freshness is part of the return type, so stale data cannot be used by accident."""

from .client import ContextFenceAdmin, ContextFenceClient
from .errors import AccessDenied, ContextFenceError, InvalidRequest, NotFound, VersionConflict
from .models import (
    ArtifactResult,
    ContextResult,
    Fresh,
    InvalidContext,
    Mismatch,
    Missing,
    RevisionHandle,
    SourceVersion,
    Stale,
    StaleContext,
    Unavailable,
    Valid,
)

__all__ = [
    "AccessDenied",
    "ArtifactResult",
    "ContextFenceAdmin",
    "ContextFenceClient",
    "ContextFenceError",
    "ContextResult",
    "Fresh",
    "InvalidContext",
    "InvalidRequest",
    "Mismatch",
    "Missing",
    "NotFound",
    "RevisionHandle",
    "SourceVersion",
    "Stale",
    "StaleContext",
    "Unavailable",
    "Valid",
    "VersionConflict",
]

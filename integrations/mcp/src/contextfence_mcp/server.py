"""Four read-only tools over stdio. This is an adapter: every freshness decision is made by the API.

The workspace and token come from the environment of this process. No tool accepts them, so a model can neither
see the credentials nor pick another workspace.
"""

from __future__ import annotations

import os
import sys
import uuid
from typing import Annotated, TypeVar
from uuid import UUID

import httpx
from contextfence import (
    AccessDenied,
    ContextFenceClient,
    ContextFenceError,
    Fresh,
    InvalidRequest,
    Missing,
    NotFound,
    RevisionHandle,
    Stale,
    StaleContext,
    Unavailable,
    Valid,
)
from mcp.server import MCPServer
from mcp.types import ToolAnnotations
from opentelemetry import trace
from pydantic import Field

from .schemas import (
    ContextResult,
    Handle,
    InvalidHandle,
    ProvenanceResult,
    RevalidationResult,
    SourceVersion,
    VersionComparison,
)
from .telemetry import TracedTransport, configure

INSTRUCTIONS = """\
Read context with get_fresh_context and keep the handle of every artifact you use. Right before you answer, call
revalidate_context once with all of those handles. Answer only on VALID. On STALE, discard what you prepared, read
the context again and prepare a new answer. If context stays unavailable, say so instead of answering from memory."""

# Hints for clients. What this process may do is limited by its read token, not by these.
READ_ONLY = ToolAnnotations(read_only_hint=True, destructive_hint=False, idempotent_hint=True, open_world_hint=False)


def _failure(error: ContextFenceError) -> dict[str, str]:
    """Reports a refused request as a state, using only the stable error code."""
    match error:
        case NotFound():
            return {"status": "NOT_FOUND", "reason": "UNKNOWN_IN_THIS_WORKSPACE"}
        case AccessDenied():
            return {"status": "UNAVAILABLE", "reason": "ACCESS_DENIED"}
        case _:
            return {"status": "UNAVAILABLE", "reason": error.code}


def read_context(client: ContextFenceClient, artifact: UUID) -> ContextResult:
    try:
        result = client.get_artifact(str(artifact))
    except ContextFenceError as e:
        return ContextResult(artifactId=artifact, **_failure(e))
    match result:
        case Fresh():
            return ContextResult(
                status="FRESH",
                artifactId=artifact,
                handle=Handle(artifactId=UUID(result.artifact_id), revisionId=UUID(result.revision_id)),
                payload=result.payload,
                sourceVersions=[SourceVersion(slug=v.slug, version=v.version) for v in result.source_versions],
            )
        case Stale():
            return ContextResult(
                status="STALE",
                artifactId=artifact,
                reason=result.reason,
                rebuilding=result.rebuilding,
                mismatches=[
                    VersionComparison(slug=m.slug, pinned=m.pinned, current=m.current) for m in result.mismatches
                ],
            )
        case Missing():
            return ContextResult(status="MISSING", artifactId=artifact, rebuilding=result.rebuilding)
        case Unavailable():
            return ContextResult(status="UNAVAILABLE", artifactId=artifact, reason=result.reason)


def revalidate(client: ContextFenceClient, handles: list[Handle]) -> RevalidationResult:
    try:
        result = client.revalidate_context(RevisionHandle(str(h.artifactId), str(h.revisionId)) for h in handles)
    except InvalidRequest as e:
        return RevalidationResult(status="INVALID_REQUEST", reason=e.code)
    except ContextFenceError as e:
        return RevalidationResult(**_failure(e))
    match result:
        case Valid():
            return RevalidationResult(status="VALID", checked=result.checked, validatedAt=result.validated_at)
        case StaleContext():
            invalid = [
                InvalidHandle(
                    handle=Handle(artifactId=UUID(i.handle.artifact_id), revisionId=UUID(i.handle.revision_id)),
                    reason=i.reason,
                )
                for i in result.invalid
            ]
            return RevalidationResult(status="STALE", reason=result.reason, invalid=invalid)
        case Unavailable():
            return RevalidationResult(status="UNAVAILABLE", reason=result.reason)


def read_provenance(client: ContextFenceClient, artifact: UUID) -> ProvenanceResult:
    try:
        lineage = client.get_lineage(str(artifact))
    except ContextFenceError as e:
        return ProvenanceResult(artifactId=artifact, **_failure(e))
    except httpx.TransportError as e:
        return ProvenanceResult(status="UNAVAILABLE", artifactId=artifact, reason=f"TRANSPORT:{type(e).__name__}")
    return ProvenanceResult(
        status=lineage["status"],
        artifactId=artifact,
        revisionId=lineage.get("revisionId"),
        sources=[
            VersionComparison(slug=m["slug"], pinned=m.get("pinned"), current=m["current"]) for m in lineage["manifest"]
        ],
    )


Result = TypeVar("Result", ContextResult, RevalidationResult, ProvenanceResult)


def _observed(result: Result) -> Result:
    """Puts the outcome on the tool span that the MCP SDK opened."""
    span = trace.get_current_span()
    span.set_attribute("contextfence.outcome", result.status)
    if result.reason:
        span.set_attribute("contextfence.reason", result.reason)
    return result


def create_server(client: ContextFenceClient) -> MCPServer:
    server = MCPServer("contextfence", version="0.1.0", instructions=INSTRUCTIONS, log_level="WARNING")

    @server.tool(annotations=READ_ONLY)
    def get_fresh_context(artifactId: UUID) -> ContextResult:
        """Read an artifact. The payload is returned only if every source it was built from is still current."""
        return _observed(read_context(client, artifactId))

    @server.tool(annotations=READ_ONLY)
    def check_context_version(artifactId: UUID, revisionId: UUID) -> RevalidationResult:
        """Check whether one exact revision that you already read is still current. Returns no payload."""
        return _observed(revalidate(client, [Handle(artifactId=artifactId, revisionId=revisionId)]))

    @server.tool(annotations=READ_ONLY)
    def revalidate_context(contexts: Annotated[list[Handle], Field(min_length=1, max_length=32)]) -> RevalidationResult:
        """Check all revisions behind a prepared answer in one database snapshot. Call this right before answering.

        VALID covers the whole set at that moment only. On anything else, discard the prepared answer."""
        return _observed(revalidate(client, contexts))

    @server.tool(annotations=READ_ONLY)
    def get_data_provenance(artifactId: UUID) -> ProvenanceResult:
        """Show which source versions an artifact was built from, next to the current ones. Never returns content."""
        return _observed(read_provenance(client, artifactId))

    return server


def main() -> None:
    try:
        url, workspace, token = (
            os.environ[f"CONTEXTFENCE_{name}"] for name in ("API_URL", "WORKSPACE_ID", "READ_TOKEN")
        )
        UUID(workspace)
        timeout = float(os.environ.get("CONTEXTFENCE_TIMEOUT_SECONDS", "5"))
    except KeyError as e:
        sys.exit(f"{e.args[0]} is not set")
    except ValueError:
        sys.exit("CONTEXTFENCE_WORKSPACE_ID must be a UUID and CONTEXTFENCE_TIMEOUT_SECONDS a number")
    # One process serves one agent session, so its calls can be grouped on the operator timeline.
    run_id = os.environ.get("CONTEXTFENCE_RUN_ID") or str(uuid.uuid4())
    stop_tracing = configure("contextfence-mcp")
    headers = {"X-ContextFence-Run": run_id}
    try:
        with ContextFenceClient(
            url, workspace, token, timeout=timeout, headers=headers, transport=TracedTransport()
        ) as client:
            create_server(client).run("stdio")
    finally:
        stop_tracing()

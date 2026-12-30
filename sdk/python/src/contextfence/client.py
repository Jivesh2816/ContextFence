from __future__ import annotations

import time
from collections.abc import Iterable, Sequence
from typing import Any

import httpx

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

_ERRORS = {400: InvalidRequest, 401: AccessDenied, 403: AccessDenied, 404: NotFound, 409: VersionConflict}


class ContextFenceClient:
    """Read-only client for one workspace.

    ``get_artifact`` returns ``Fresh``, ``Stale``, ``Missing`` or ``Unavailable``. Timeouts and connection
    failures become ``Unavailable``: there is no unguarded fallback, and nothing is cached here.
    """

    def __init__(
        self,
        base_url: str,
        workspace_id: str,
        token: str,
        *,
        timeout: float = 5.0,
        transport: httpx.BaseTransport | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        self.workspace_id = workspace_id
        self._http = httpx.Client(
            base_url=base_url.rstrip("/"),
            timeout=timeout,
            transport=transport,
            headers={**(headers or {}), "Authorization": f"Bearer {token}"},
        )

    def __enter__(self) -> ContextFenceClient:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def close(self) -> None:
        self._http.close()

    def get_artifact(self, artifact_id: str) -> ArtifactResult:
        try:
            response = self._http.get(self._path(f"/artifacts/{artifact_id}"))
        except httpx.TransportError as e:
            return Unavailable(artifact_id, f"TRANSPORT:{type(e).__name__}")
        body = _json(response)
        status = body.get("status")
        # The HTTP code and the body have to agree before content is trusted.
        if response.status_code == 200 and status == "FRESH":
            return Fresh(
                artifact_id=body["artifactId"],
                revision_id=body["revisionId"],
                generation=body["generation"],
                payload=body["payload"],
                source_versions=tuple(
                    SourceVersion(v["sourceId"], v["slug"], v["version"]) for v in body["sourceVersions"]
                ),
                validated_at=body["validatedAt"],
            )
        if response.status_code == 409 and status == "STALE":
            mismatches = tuple(
                Mismatch(m["sourceId"], m["slug"], m.get("pinned"), m["current"]) for m in body.get("mismatches", [])
            )
            return Stale(artifact_id, body["reason"], body["rebuilding"], mismatches)
        if response.status_code == 202 and status == "MISSING":
            return Missing(artifact_id, body["rebuilding"])
        if response.status_code < 400 or response.status_code >= 500:
            return Unavailable(artifact_id, body.get("reason") or f"HTTP_{response.status_code}")
        raise _error(response, body)

    def wait_for_fresh(
        self, artifact_id: str, *, timeout: float = 10.0, initial_delay: float = 0.05, max_delay: float = 1.0
    ) -> ArtifactResult:
        """Polls with growing delay until fresh or until ``timeout``. The last result is returned either way."""
        deadline = time.monotonic() + timeout
        delay = initial_delay
        while True:
            result = self.get_artifact(artifact_id)
            remaining = deadline - time.monotonic()
            if isinstance(result, Fresh) or remaining <= 0:
                return result
            time.sleep(min(delay, remaining))
            delay = min(delay * 2, max_delay)

    def revalidate_context(self, handles: Iterable[RevisionHandle]) -> ContextResult:
        """Checks, in one database snapshot, that all of these exact revisions are still current.

        Pass the handle of every artifact that went into a prepared answer, right before using the answer.
        Anything but ``Valid`` means: discard it, read again and prepare a new one, or give up.
        """
        contexts = [{"artifactId": h.artifact_id, "revisionId": h.revision_id} for h in handles]
        try:
            response = self._http.post(self._path("/context/revalidate"), json={"contexts": contexts})
        except httpx.TransportError as e:
            return Unavailable(None, f"TRANSPORT:{type(e).__name__}")
        body = _json(response)
        status = body.get("status")
        if response.status_code == 200 and status == "VALID":
            return Valid(body["checked"], body["validatedAt"])
        if response.status_code == 409 and status == "STALE":
            invalid = tuple(
                InvalidContext(RevisionHandle(c["artifactId"], c["revisionId"]), c["reason"])
                for c in body["invalidContexts"]
            )
            return StaleContext(body["reason"], invalid)
        if response.status_code < 400 or response.status_code >= 500:
            return Unavailable(None, body.get("reason") or f"HTTP_{response.status_code}")
        raise _error(response, body)

    def get_lineage(self, artifact_id: str) -> dict[str, Any]:
        """Provenance metadata: direct inputs and pinned versus current versions. Never content."""
        return self._request("GET", f"/artifacts/{artifact_id}/lineage")

    def list_artifacts(self) -> list[dict[str, Any]]:
        return self._request("GET", "/artifacts", params={"limit": 200})["items"]

    def list_sources(self) -> list[dict[str, Any]]:
        return self._request("GET", "/sources", params={"limit": 200})["items"]

    def list_jobs(self, **filters: Any) -> list[dict[str, Any]]:
        return self._request("GET", "/jobs", params={"limit": 200, **filters})["items"]

    def list_events(self, **filters: Any) -> list[dict[str, Any]]:
        return self._request("GET", "/events", params={"limit": 200, **filters})["items"]

    def metrics_summary(self) -> dict[str, Any]:
        return self._request("GET", "/metrics/summary")

    def _path(self, path: str) -> str:
        return f"/api/v1/workspaces/{self.workspace_id}{path}"

    def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        return _send(self._http, method, self._path(path), **kwargs)


class ContextFenceAdmin(ContextFenceClient):
    """Adds the write operations. Needs the admin token; keep it out of agents and browsers."""

    @classmethod
    def create_workspace(cls, base_url: str, slug: str, token: str, **options: Any) -> ContextFenceAdmin:
        client = cls(base_url, "", token, **options)
        client.workspace_id = _send(client._http, "POST", "/api/v1/workspaces", json={"slug": slug})["id"]
        return client

    def create_source(self, slug: str, content: str) -> str:
        return self._request("POST", "/sources", json={"slug": slug, "content": content})["id"]

    def update_source(self, source_id: str, expected_version: int, content: str) -> int:
        """Returns the new version, or raises VersionConflict if ``expected_version`` is not current."""
        body = {"expectedVersion": expected_version, "content": content}
        return self._request("PATCH", f"/sources/{source_id}", json=body)["currentVersion"]

    def register_artifact(
        self,
        slug: str,
        recipe_type: str,
        config: dict[str, Any],
        *,
        sources: Sequence[str] = (),
        artifacts: Sequence[str] = (),
    ) -> str:
        body = {
            "slug": slug,
            "recipeType": recipe_type,
            "config": config,
            "sourceIds": list(sources),
            "artifactIds": list(artifacts),
        }
        return self._request("POST", "/artifacts", json=body)["id"]

    def rebuild(self, artifact_id: str) -> int:
        return self._request("POST", f"/artifacts/{artifact_id}/rebuild")["generation"]


def _send(http: httpx.Client, method: str, path: str, **kwargs: Any) -> Any:
    response = http.request(method, path, **kwargs)
    body = _json(response)
    if response.is_success:
        return body
    raise _error(response, body)


def _json(response: httpx.Response) -> Any:
    try:
        return response.json()
    except ValueError:
        return {}


def _error(response: httpx.Response, body: dict[str, Any]) -> ContextFenceError:
    kind = _ERRORS.get(response.status_code, ContextFenceError)
    return kind(response.status_code, body.get("code", f"HTTP_{response.status_code}"), body.get("message", ""))

import json

import httpx
import pytest

from contextfence import (
    AccessDenied,
    ContextFenceAdmin,
    ContextFenceClient,
    Fresh,
    InvalidRequest,
    Missing,
    NotFound,
    RevisionHandle,
    Stale,
    StaleContext,
    Unavailable,
    Valid,
    VersionConflict,
)

FRESH = {
    "artifactId": "a",
    "status": "FRESH",
    "revisionId": "r2",
    "generation": 3,
    "sourceVersions": [{"sourceId": "s", "slug": "hours", "version": 2}],
    "payload": {"text": "9 AM"},
    "validatedAt": "2026-12-30T15:00:00Z",
}
STALE = {
    "artifactId": "a",
    "status": "STALE",
    "rebuilding": True,
    "reason": "SOURCE_VERSION_CHANGED",
    "mismatches": [{"sourceId": "s", "slug": "hours", "pinned": 1, "current": 2}],
}


def client(handler, cls=ContextFenceClient):
    return cls("http://cf", "ws", "token", transport=httpx.MockTransport(handler))


def answering(status, body):
    return client(lambda request: httpx.Response(status, json=body))


def test_fresh_carries_content_and_the_exact_handle():
    def handler(request):
        assert request.url.path == "/api/v1/workspaces/ws/artifacts/a"
        assert request.headers["authorization"] == "Bearer token"
        return httpx.Response(200, json=FRESH)

    result = client(handler).get_artifact("a")
    assert isinstance(result, Fresh)
    assert result.text == "9 AM"
    assert result.handle == RevisionHandle("a", "r2")
    assert result.source_versions[0].version == 2


def test_stale_and_missing_have_no_content_attribute():
    stale = answering(409, STALE).get_artifact("a")
    assert isinstance(stale, Stale) and stale.rebuilding and stale.mismatches[0].current == 2
    missing = answering(202, {"status": "MISSING", "rebuilding": True}).get_artifact("a")
    assert missing == Missing("a", True)
    assert not hasattr(stale, "payload") and not hasattr(missing, "payload")


@pytest.mark.parametrize("error", [httpx.ConnectError("refused"), httpx.ReadTimeout("slow")])
def test_transport_failure_is_unavailable(error):
    def handler(request):
        raise error

    assert isinstance(client(handler).get_artifact("a"), Unavailable)


@pytest.mark.parametrize(
    ("status", "body"),
    [
        (503, {"status": "UNAVAILABLE", "reason": "VALIDATION_UNAVAILABLE"}),
        (502, {}),
        (200, {**FRESH, "status": "STALE"}),  # contradictory answer: do not trust the content
        (202, FRESH),
    ],
)
def test_anything_unconvincing_is_unavailable(status, body):
    assert isinstance(answering(status, body).get_artifact("a"), Unavailable)


@pytest.mark.parametrize(
    ("status", "error"), [(400, InvalidRequest), (401, AccessDenied), (403, AccessDenied), (404, NotFound)]
)
def test_caller_mistakes_raise(status, error):
    with pytest.raises(error):
        answering(status, {"code": "X", "message": "m"}).get_artifact("a")


def test_wait_for_fresh_polls_until_fresh():
    answers = [httpx.Response(409, json=STALE), httpx.Response(409, json=STALE), httpx.Response(200, json=FRESH)]
    result = client(lambda request: answers.pop(0)).wait_for_fresh("a", timeout=5, initial_delay=0.001)
    assert isinstance(result, Fresh)
    assert answers == []


def test_wait_for_fresh_gives_up_and_reports_the_last_state():
    result = answering(409, STALE).wait_for_fresh("a", timeout=0.05, initial_delay=0.01)
    assert isinstance(result, Stale)


def test_update_conflict_is_explicit():
    admin = client(lambda r: httpx.Response(409, json={"code": "VERSION_CONFLICT", "message": "m"}), ContextFenceAdmin)
    with pytest.raises(VersionConflict) as caught:
        admin.update_source("s", 1, "x")
    assert caught.value.code == "VERSION_CONFLICT"


HANDLE = RevisionHandle("a", "r1")


def test_revalidation_sends_exactly_the_held_revisions():
    def handler(request):
        assert request.url.path == "/api/v1/workspaces/ws/context/revalidate"
        assert json.loads(request.content) == {"contexts": [{"artifactId": "a", "revisionId": "r1"}]}
        return httpx.Response(200, json={"status": "VALID", "checked": 1, "validatedAt": "t"})

    assert client(handler).revalidate_context([HANDLE]) == Valid(1, "t")


def test_stale_context_names_the_invalid_revision():
    body = {
        "status": "STALE",
        "reason": "SOURCE_VERSION_CHANGED",
        "invalidContexts": [{"artifactId": "a", "revisionId": "r1", "reason": "SOURCE_VERSION_CHANGED"}],
    }
    result = answering(409, body).revalidate_context([HANDLE])
    assert isinstance(result, StaleContext) and result.invalid[0].handle == HANDLE


@pytest.mark.parametrize(("status", "body"), [(503, {"status": "UNAVAILABLE"}), (200, {}), (200, {"status": "STALE"})])
def test_unconvincing_revalidation_is_unavailable(status, body):
    assert isinstance(answering(status, body).revalidate_context([HANDLE]), Unavailable)


def test_unknown_context_raises():
    with pytest.raises(NotFound):
        answering(404, {"code": "NOT_FOUND"}).revalidate_context([HANDLE])

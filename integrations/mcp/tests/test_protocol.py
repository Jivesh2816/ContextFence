"""Starts the real server as a subprocess and talks MCP to it over stdio. Only the HTTP API behind it is scripted."""

from __future__ import annotations

import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from anyio.from_thread import start_blocking_portal
from mcp import Client, StdioServerParameters

WS = "00000000-0000-4000-8000-000000000001"
A = "00000000-0000-4000-8000-00000000000a"
R1 = "00000000-0000-4000-8000-0000000000f1"
SECRET = "test-reader-token"
OLD_TEXT = "open at 8"
TOOLS = {"get_fresh_context", "check_context_version", "get_data_provenance", "revalidate_context"}

FRESH = {
    "status": "FRESH",
    "artifactId": A,
    "revisionId": R1,
    "generation": 1,
    "payload": {"text": OLD_TEXT},
    "sourceVersions": [{"sourceId": WS, "slug": "hours", "version": 1}],
    "validatedAt": "t",
}
STALE = {
    "status": "STALE",
    "artifactId": A,
    "reason": "SOURCE_VERSION_CHANGED",
    "rebuilding": True,
    "mismatches": [{"sourceId": WS, "slug": "hours", "pinned": 1, "current": 2}],
}


class ScriptedApi:
    def __init__(self) -> None:
        self.reset()
        api = self

        class Handler(BaseHTTPRequestHandler):
            def _handle(self) -> None:
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length)) if length else None
                api.requests.append((self.command, self.path, dict(self.headers), body))
                if api.answer is None:
                    return self.connection.close()
                status, answer = api.answer
                raw = json.dumps(answer).encode()
                self.send_response(status)
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            do_GET = do_POST = _handle

            def log_message(self, *_: object) -> None:
                pass

        self.http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.http.server_port}"

    def reset(self) -> None:
        # None drops the connection without an answer.
        self.answer: tuple[int, dict] | None = (200, FRESH)
        self.requests: list[tuple[str, str, dict, dict | None]] = []

    def stop(self) -> None:
        self.http.shutdown()
        self.http.server_close()


class Session:
    """Synchronous face of one MCP client session."""

    def __init__(self, portal, client: Client) -> None:
        self._portal, self._client = portal, client

    def tools(self) -> dict:
        return {t.name: t for t in self._portal.call(self._client.list_tools).tools}

    def raw(self, tool: str, arguments: dict):
        return self._portal.call(self._client.call_tool, tool, arguments, 20)

    def call(self, tool: str, **arguments) -> dict:
        result = self.raw(tool, arguments)
        assert not result.is_error, result.content
        assert SECRET not in result.model_dump_json()
        return result.structured_content


@pytest.fixture(scope="module")
def shared():
    api = ScriptedApi()
    env = {"CONTEXTFENCE_API_URL": api.url, "CONTEXTFENCE_WORKSPACE_ID": WS, "CONTEXTFENCE_READ_TOKEN": SECRET}
    server = StdioServerParameters(command=sys.executable, args=["-m", "contextfence_mcp"], env=env)
    with start_blocking_portal() as portal, portal.wrap_async_context_manager(Client(server)) as client:
        yield api, Session(portal, client)
    api.stop()


@pytest.fixture
def api(shared):
    shared[0].reset()
    return shared[0]


@pytest.fixture
def mcp(shared):
    return shared[1]


def test_exactly_four_read_only_tools_with_typed_schemas(api, mcp):
    tools = mcp.tools()
    assert set(tools) == TOOLS
    for tool in tools.values():
        assert tool.annotations.read_only_hint and not tool.annotations.destructive_hint
        assert tool.output_schema["properties"]["status"]["enum"]
        # Credentials and workspace belong to the server. A model must not be able to choose them.
        assert set(tool.input_schema["properties"]) <= {"artifactId", "revisionId", "contexts"}
    batch = tools["revalidate_context"].input_schema["properties"]["contexts"]
    assert (batch["minItems"], batch["maxItems"]) == (1, 32)


def test_fresh_context_then_rejection_of_the_held_handle(api, mcp):
    fresh = mcp.call("get_fresh_context", artifactId=A)
    assert fresh["status"] == "FRESH" and fresh["payload"] == {"text": OLD_TEXT}
    assert fresh["handle"] == {"artifactId": A, "revisionId": R1}

    api.answer = (409, STALE)
    stale = mcp.call("get_fresh_context", artifactId=A)
    assert stale["status"] == "STALE" and stale["payload"] is None and stale["handle"] is None
    assert stale["mismatches"] == [{"slug": "hours", "pinned": 1, "current": 2}]

    reason = "SOURCE_VERSION_CHANGED"
    invalid = [{**fresh["handle"], "reason": reason}]
    api.answer = (409, {"status": "STALE", "reason": reason, "invalidContexts": invalid})
    rejected = mcp.call("revalidate_context", contexts=[fresh["handle"]])
    assert rejected["status"] == "STALE" and rejected["invalid"] == [{"handle": fresh["handle"], "reason": reason}]
    assert mcp.call("check_context_version", **fresh["handle"])["status"] == "STALE"
    # Both tools use the one batch endpoint with exactly the held revision.
    for method, path, headers, body in api.requests[-2:]:
        assert (method, path) == ("POST", f"/api/v1/workspaces/{WS}/context/revalidate")
        assert body == {"contexts": [fresh["handle"]]}
        assert headers["Authorization"] == f"Bearer {SECRET}" and headers["X-ContextFence-Run"]


def test_provenance_labels_a_stale_artifact_without_content(api, mcp):
    manifest = [{"sourceId": WS, "slug": "hours", "pinned": 1, "current": 2, "matches": False}]
    api.answer = (200, {"artifactId": A, "status": "STALE", "revisionId": R1, "manifest": manifest})

    result = mcp.call("get_data_provenance", artifactId=A)
    assert result["status"] == "STALE" and result["sources"] == [{"slug": "hours", "pinned": 1, "current": 2}]
    assert "payload" not in result


def test_malformed_arguments_never_reach_the_api(api, mcp):
    handle = {"artifactId": A, "revisionId": R1}
    for tool, arguments in [
        ("get_fresh_context", {"artifactId": "../../other"}),
        ("get_fresh_context", {}),
        ("check_context_version", {"artifactId": A}),
        ("revalidate_context", {"contexts": []}),
        ("revalidate_context", {"contexts": [handle] * 33}),
        ("revalidate_context", {"contexts": [{**handle, "workspaceId": WS}]}),
    ]:
        assert mcp.raw(tool, arguments).is_error, (tool, arguments)
    assert api.requests == []


@pytest.mark.parametrize(
    ("http_status", "body", "expected", "reason"),
    [
        (404, {"code": "NOT_FOUND"}, "NOT_FOUND", "UNKNOWN_IN_THIS_WORKSPACE"),
        (401, {"code": "UNAUTHORIZED"}, "UNAVAILABLE", "ACCESS_DENIED"),
        (503, {"status": "UNAVAILABLE", "reason": "VALIDATION_UNAVAILABLE"}, "UNAVAILABLE", "VALIDATION_UNAVAILABLE"),
        # A server error that claims to be fresh must not be believed.
        (500, FRESH, "UNAVAILABLE", "HTTP_500"),
    ],
)
def test_failures_are_states_without_payload(api, mcp, http_status, body, expected, reason):
    api.answer = (http_status, body)

    read = mcp.call("get_fresh_context", artifactId=A)
    assert (read["status"], read["reason"], read["payload"]) == (expected, reason, None)
    for tool, arguments in [
        ("check_context_version", {"artifactId": A, "revisionId": R1}),
        ("get_data_provenance", {"artifactId": A}),
    ]:
        assert mcp.call(tool, **arguments)["status"] == expected


def test_lost_connection_is_unavailable(api, mcp):
    api.answer = None
    for tool, arguments in [
        ("get_fresh_context", {"artifactId": A}),
        ("get_data_provenance", {"artifactId": A}),
        ("revalidate_context", {"contexts": [{"artifactId": A, "revisionId": R1}]}),
    ]:
        result = mcp.call(tool, **arguments)
        assert result["status"] == "UNAVAILABLE" and result["reason"].startswith("TRANSPORT:")

"""A small cooperative agent. It reaches ContextFence only through the MCP tools, like any other MCP client.

The loop is the point: read, keep the handles, prepare, check exactly those handles, and only then answer. There is
no model here. The "generation" step is a plain function, so every run is repeatable.
"""

from __future__ import annotations

import os
import sys
import time
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field

from anyio.from_thread import start_blocking_portal
from mcp import Client, StdioServerParameters
from opentelemetry import trace

tracer = trace.get_tracer("contextfence.agent")


class McpTools:
    """One MCP session, callable from ordinary code. Records every call, without payloads."""

    def __init__(self, portal, client: Client) -> None:
        self._portal, self._client = portal, client
        self.transcript: list[dict] = []

    def names(self) -> list[str]:
        return [t.name for t in self._portal.call(self._client.list_tools).tools]

    def call(self, tool: str, **arguments) -> dict:
        started = time.perf_counter()
        result = self._portal.call(self._client.call_tool, tool, arguments, 15)
        if result.is_error:
            raise RuntimeError(f"{tool} rejected its arguments")
        answer = result.structured_content
        self.transcript.append(
            {
                "tool": tool,
                "arguments": arguments,
                "result": {k: v for k, v in answer.items() if k != "payload" and v not in (None, [])},
                "payloadReceived": answer.get("payload") is not None,
                "ms": round((time.perf_counter() - started) * 1000, 2),
            }
        )
        return answer


@contextmanager
def mcp_tools(api_url: str, workspace_id: str, read_token: str, **env: str) -> Iterator[McpTools]:
    """Starts the real stdio server with a read-only token."""
    settings = {
        "CONTEXTFENCE_API_URL": api_url,
        "CONTEXTFENCE_WORKSPACE_ID": workspace_id,
        "CONTEXTFENCE_READ_TOKEN": read_token,
        # The server exports to the same collector as this process, if there is one.
        **{k: v for k, v in os.environ.items() if k.startswith("OTEL_")},
        **env,
    }
    server = StdioServerParameters(command=sys.executable, args=["-m", "contextfence_mcp"], env=settings)
    with start_blocking_portal() as portal, portal.wrap_async_context_manager(Client(server)) as client:
        failure: BaseException | None = None
        try:
            yield McpTools(portal, client)
        except BaseException as e:  # Close the session normally first, or the error drowns in its exception groups.
            failure = e
    if failure:
        raise failure


@dataclass
class Outcome:
    status: str = "ABSTAINED"
    answer: str | None = None
    reason: str | None = None
    prepared: int = 0
    # Reason of every rejected check. The rejected text itself is not kept anywhere.
    discarded: list[str] = field(default_factory=list)
    handles: list[dict] = field(default_factory=list)
    trace_id: str | None = None


def nothing() -> None:
    pass


@dataclass
class CooperativeAgent:
    tools: McpTools
    artifacts: Sequence[str]
    prepare: Callable[[list[str]], str]
    revalidate: bool = True
    max_answers: int = 3
    max_wait: float = 15.0
    # Test hooks: run while an answer is prepared but unchecked, and right after one was discarded.
    while_prepared: Callable[[], None] = nothing
    after_discard: Callable[[], None] = nothing
    log: Callable[[str], None] = lambda _: None

    def run(self) -> Outcome:
        with tracer.start_as_current_span("contextfence.agent.run") as span:
            outcome = self._run()
            span.set_attribute("contextfence.outcome", outcome.status)
            span.set_attribute("contextfence.agent.prepared", outcome.prepared)
            span.set_attribute("contextfence.agent.discarded", len(outcome.discarded))
            outcome.trace_id = f"{span.get_span_context().trace_id:032x}" if span.is_recording() else None
            return outcome

    def _run(self) -> Outcome:
        outcome = Outcome()
        deadline = time.monotonic() + self.max_wait
        while outcome.prepared < self.max_answers:
            contexts = self._read_all(deadline, outcome)
            if contexts is None:
                return outcome
            handles = [c["handle"] for c in contexts]
            with tracer.start_as_current_span("contextfence.agent.prepare"):
                draft = self.prepare([c["payload"]["text"] for c in contexts])
            outcome.prepared += 1
            self.log(f"prepared an answer from {len(handles)} context(s)")
            self.while_prepared()

            if self.revalidate:
                check = self.tools.call("revalidate_context", contexts=handles)
                self.log(f"revalidated the exact revisions it used: {check['status']} {check.get('reason') or ''}")
                if check["status"] != "VALID":
                    # The old text must not survive under a newer handle, so the next round starts from a new read.
                    del draft
                    outcome.discarded.append(check["reason"])
                    outcome.reason = check["reason"]
                    self.log("discarded the prepared answer")
                    self.after_discard()
                    continue
            outcome.status, outcome.answer, outcome.reason, outcome.handles = "ANSWERED", draft, None, handles
            return outcome
        self.log("abstained: no answer survived its check")
        return outcome

    def _read_all(self, deadline: float, outcome: Outcome) -> list[dict] | None:
        """Every context has to be fresh. One missing piece means there is nothing to answer from."""
        delay = 0.1
        while True:
            contexts = []
            for artifact in self.artifacts:
                context = self.tools.call("get_fresh_context", artifactId=artifact)
                if context["status"] != "FRESH":
                    break
                contexts.append(context)
            else:
                return contexts
            outcome.reason = context["reason"] or context["status"]
            remaining = deadline - time.monotonic()
            if context["status"] == "NOT_FOUND" or remaining <= 0:
                self.log(f"abstained: context is {context['status']}")
                return None
            self.log(f"context is {context['status']}, waiting")
            time.sleep(min(delay, remaining))
            delay = min(delay * 2, 2.0)

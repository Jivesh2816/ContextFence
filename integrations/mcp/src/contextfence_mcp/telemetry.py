"""Optional tracing. Without OTEL_EXPORTER_OTLP_ENDPOINT all of this is a no-op.

The MCP SDK already creates spans for tool calls and passes the trace context between client and server. What is
missing is the step from here to the HTTP API, so that is all this module adds.
"""

from __future__ import annotations

import os
import sys
from collections.abc import Callable

import httpx
from opentelemetry import propagate, trace
from opentelemetry.trace import SpanKind, StatusCode

_tracer = trace.get_tracer("contextfence.mcp")


def configure(service_name: str) -> Callable[[], None]:
    """Starts exporting if an endpoint is configured. Returns the function that flushes and stops it."""
    if not os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT"):
        return lambda: None
    try:
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
        from opentelemetry.sdk.resources import Resource
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import BatchSpanProcessor
    except ImportError:
        print("tracing needs: pip install 'contextfence-mcp[otel]'", file=sys.stderr)
        return lambda: None
    provider = TracerProvider(resource=Resource.create({"service.name": service_name}))
    # Small and bounded: with the collector away, spans are dropped and tool calls carry on.
    provider.add_span_processor(
        BatchSpanProcessor(OTLPSpanExporter(timeout=2), max_queue_size=1024, schedule_delay_millis=500)
    )
    trace.set_tracer_provider(provider)
    return provider.shutdown


class TracedTransport(httpx.BaseTransport):
    """Records each API call and passes the W3C trace context on. The URL holds IDs only; headers are not recorded."""

    def __init__(self, inner: httpx.BaseTransport | None = None) -> None:
        self._inner = inner or httpx.HTTPTransport()

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        attributes = {"http.request.method": request.method, "url.path": request.url.path}
        with _tracer.start_as_current_span(
            f"HTTP {request.method}", kind=SpanKind.CLIENT, attributes=attributes, record_exception=False
        ) as span:
            propagate.inject(request.headers)
            response = self._inner.handle_request(request)
            span.set_attribute("http.response.status_code", response.status_code)
            if response.status_code >= 500:
                span.set_status(StatusCode.ERROR)
            return response

    def close(self) -> None:
        self._inner.close()

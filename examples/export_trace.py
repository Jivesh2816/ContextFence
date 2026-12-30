"""Collects the traces of one agent demo run from the local Jaeger and writes them as JSON and as a readable tree.

Usage: python examples/export_trace.py examples/out/agent-demo.json docs/evidence/agent-trace
"""

from __future__ import annotations

import json
import sys
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx

JAEGER = "http://127.0.0.1:16686"
SERVICES = ["contextfence-agent", "contextfence-mcp", "contextfence-api", "contextfence-worker"]
# Everything else (IDs of threads, library versions, URLs) is noise in the exported evidence.
KEEP = ("contextfence.", "http.response.status_code", "status", "error", "gen_ai.tool.name", "url.path", "uri")


def fetch() -> list[list[dict]]:
    """All spans of the last hour, grouped by trace and ordered by start time."""
    now = datetime.now(UTC)
    traces: dict[str, dict[str, dict]] = {}
    for service in SERVICES:
        query = {
            "query.service_name": service,
            "query.start_time_min": (now - timedelta(hours=1)).isoformat(),
            "query.start_time_max": now.isoformat(),
            "query.num_traces": 1500,
        }
        response = httpx.get(f"{JAEGER}/api/v3/traces", params=query, timeout=20).raise_for_status()
        for resource in response.json()["result"].get("resourceSpans", []):
            name = plain(resource["resource"]["attributes"])["service.name"]
            for scope in resource["scopeSpans"]:
                for span in scope["spans"]:
                    traces.setdefault(span["traceId"], {})[span["spanId"]] = simplify(name, span)
    return [sorted(spans.values(), key=lambda s: s["startUs"]) for spans in traces.values()]


def plain(attributes: list[dict]) -> dict:
    return {a["key"]: next(iter(a["value"].values()), None) for a in attributes}


def simplify(service: str, span: dict) -> dict:
    start, end = int(span["startTimeUnixNano"]), int(span["endTimeUnixNano"])
    return {
        "traceId": span["traceId"],
        "spanId": span["spanId"],
        "parentSpanId": span.get("parentSpanId") or None,
        "linksTo": [{"traceId": link["traceId"], "spanId": link["spanId"]} for link in span.get("links", [])],
        "service": service,
        "name": span["name"],
        "startUs": start // 1000,
        "durationMs": round((end - start) / 1e6, 2),
        "attributes": {k: v for k, v in plain(span.get("attributes", [])).items() if k.startswith(KEEP)},
    }


def render(traces: list[list[dict]], names: dict[str, str]) -> str:
    origin = traces[0][0]["startUs"]
    by_id = {s["spanId"]: s for spans in traces for s in spans}
    lines: list[str] = []

    def label(span: dict) -> str:
        a = span["attributes"]
        subject = names.get(a.get("contextfence.artifact.id") or a.get("contextfence.source.id") or "", "")
        version = f"v{a['contextfence.source.version']}" if "contextfence.source.version" in a else ""
        results = [a.get("contextfence.outcome"), a.get("contextfence.reason")]
        outcome = " ".join(r for r in results if r and r != "NONE")
        return "  ".join(x for x in (span["name"], subject, version, outcome) if x)

    def walk(span: dict, spans: list[dict], depth: int) -> None:
        at = (span["startUs"] - origin) / 1000
        service = span["service"].removeprefix("contextfence-")
        lines.append(f"{at:9.1f} ms  {service:<7} {'  ' * depth}{label(span)}")
        for link in span["linksTo"]:
            cause = by_id.get(link["spanId"])
            text = f"{cause['name']} in trace {link['traceId'][:8]}" if cause else f"trace {link['traceId'][:8]}"
            lines.append(f"{'':21}{'  ' * depth}  ^ caused by {text}")
        for child in spans:
            if child["parentSpanId"] == span["spanId"]:
                walk(child, spans, depth + 1)

    for spans in traces:
        lines.append(f"\ntrace {spans[0]['traceId'][:8]}")
        known = {s["spanId"] for s in spans}
        for root in spans:
            if root["parentSpanId"] not in known:
                walk(root, spans, 0)
    return "\n".join(lines).strip() + "\n"


def main() -> None:
    report = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    workspace, first = report["workspace"], report["runs"][0]
    names = {id_: slug for group in ("sources", "artifacts") for slug, id_ in workspace[group].items()}
    time.sleep(2)  # the services export in batches
    traces = fetch()
    agent = next((t for t in traces if t[0]["traceId"] == first["trace_id"]), None)
    if agent is None:
        sys.exit("the agent's trace is not in Jaeger")
    begin, end = agent[0]["startUs"], agent[0]["startUs"] + agent[0]["durationMs"] * 1000

    def belongs(spans: list[dict]) -> bool:
        ids = {str(v) for s in spans for v in s["attributes"].values()}
        overlaps = spans[0]["startUs"] <= end and max(s["startUs"] + s["durationMs"] * 1000 for s in spans) >= begin
        return overlaps and any(id_ in names for id_ in ids) and not is_polling(spans)

    def is_polling(spans: list[dict]) -> bool:
        """Status polls of the demo script itself."""
        return spans[0]["service"] == "contextfence-agent" and spans[0]["name"].startswith("HTTP GET")

    chosen = sorted((t for t in traces if belongs(t)), key=lambda t: t[0]["startUs"])
    target = Path(sys.argv[2])
    target.parent.mkdir(parents=True, exist_ok=True)
    target.with_suffix(".json").write_text(json.dumps(chosen, indent=1) + "\n", encoding="utf-8", newline="\n")
    text = render(chosen, names)
    target.with_suffix(".txt").write_text(text, encoding="utf-8", newline="\n")
    print(text)


if __name__ == "__main__":
    main()

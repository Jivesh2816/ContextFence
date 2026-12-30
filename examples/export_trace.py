"""Collects the traces of one agent demo run from the local Jaeger and writes them as JSON and as a readable tree.

Usage: python examples/export_trace.py examples/out/agent-demo.json docs/evidence/agent-trace
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import httpx

JAEGER = "http://127.0.0.1:16686"
SERVICES = ["contextfence-agent", "contextfence-mcp", "contextfence-api", "contextfence-worker"]
# Everything else (IDs of threads, library versions, URLs) is noise in the exported evidence.
KEEP = ("contextfence.", "http.response.status_code", "status", "error", "gen_ai.tool.name", "url.path", "uri")


def fetch() -> dict[str, dict]:
    traces: dict[str, dict] = {}
    for service in SERVICES:
        query = {"service": service, "limit": 1500, "lookback": "1h"}
        for found in httpx.get(f"{JAEGER}/api/traces", params=query, timeout=20).raise_for_status().json()["data"]:
            traces[found["traceID"]] = found
    return traces


def simplify(trace: dict) -> list[dict]:
    spans = []
    for span in trace["spans"]:
        parents = [r for r in span["references"] if r["refType"] == "CHILD_OF" and r["traceID"] == trace["traceID"]]
        links = [r for r in span["references"] if r not in parents]
        spans.append(
            {
                "traceId": trace["traceID"],
                "spanId": span["spanID"],
                "parentSpanId": parents[0]["spanID"] if parents else None,
                "linksTo": [{"traceId": r["traceID"], "spanId": r["spanID"]} for r in links],
                "service": trace["processes"][span["processID"]]["serviceName"],
                "name": span["operationName"],
                "startUs": span["startTime"],
                "durationMs": round(span["duration"] / 1000, 2),
                "attributes": {t["key"]: t["value"] for t in span["tags"] if t["key"].startswith(KEEP)},
            }
        )
    return sorted(spans, key=lambda s: s["startUs"])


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
    traces = [simplify(t) for t in fetch().values()]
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

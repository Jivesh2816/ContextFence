#!/usr/bin/env bash
# Starts the local stack and runs the cooperative agent over a real MCP connection. No model, no API keys.
# With --trace it also starts a local Jaeger and saves the linked traces of the run.
set -euo pipefail
cd "$(dirname "$0")/.."
python="$(scripts/python-env.sh)"
report=examples/out/agent-demo.json
if [ "${1:-}" = "--trace" ]; then
  docker compose -f compose.yaml -f compose.observability.yaml up -d --build --wait api worker jaeger
  OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 "$python" examples/agent_demo.py "$report"
  "$python" examples/export_trace.py "$report" examples/out/agent-trace
  echo "Jaeger: http://127.0.0.1:16686"
else
  docker compose up -d --build --wait api worker
  "$python" examples/agent_demo.py "$report"
fi

#!/usr/bin/env bash
# Benchmarks an isolated stack (own containers, ports and volume) and removes it afterwards.
# Usage: scripts/run-benchmark.sh [sparse] [dense] [smoke] [--out DIR]
#        scripts/run-benchmark.sh agent [--repetitions N]
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME=contextfence-bench
export CONTEXTFENCE_API_PORT=18080 CONTEXTFENCE_WORKER_PORT=18081 CONTEXTFENCE_PROCESSING_DELAY=20ms
python="$(scripts/python-env.sh)"
trap 'docker compose down -v --remove-orphans >/dev/null 2>&1' EXIT
docker compose up -d --build --wait api worker
if [ "${1:-}" = "agent" ]; then
  "$python" benchmarks/agent_eval.py "${@:2}"
else
  "$python" benchmarks/run.py "$@"
fi

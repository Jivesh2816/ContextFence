#!/usr/bin/env bash
# Starts the local stack and runs the deterministic race demo. No API keys, no paid services.
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose up -d --build --wait api worker
"$(scripts/python-env.sh)" examples/race_demo.py

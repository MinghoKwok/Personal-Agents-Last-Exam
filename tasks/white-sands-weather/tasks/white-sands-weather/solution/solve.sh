#!/usr/bin/env bash
# Reference solution for Task #95 (white-sands-weather). Until the shared session runner (#135) exists, the reference
# trajectory is played by tools/reference_run.cjs on the real Core: Gustline (#126) with the task seed, binding and a
# read-only task policy, the events at their release times, the reference tool calls of S1 and S3 through the Agent MCP
# connection (Infra and the agent on separate connections), and the reference replies (tools/reference_replies.json).
# It writes EVIDENCE.json in the grader's contract; tests/test.sh then scores it.
# Gustline is not merged yet: set GUSTLINE_DIR to a Gustline checkout (default: apps/gustline in this checkout).
# PLACEHOLDER for Harbor: solve.sh runs in the agent container, which has neither tests/ (the reference does not need it;
# the checks against tests/gold.json are skipped there) nor the package tools/, the Core and Gustline until an
# environment image provides them (#135).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG="$(cd "$HERE/../../.." && pwd)"
OUT="${PALE_EVIDENCE:-$PKG/demo/white-sands-weather/evidence/runs/reference/EVIDENCE.json}"
node "$PKG/tools/reference_run.cjs" --out "$OUT"

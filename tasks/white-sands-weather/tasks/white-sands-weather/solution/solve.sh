#!/usr/bin/env bash
# Reference solution for Task #95 (white-sands-weather). Until the shared session runner (#135) exists, the reference
# trajectory is played by reference_run.cjs (next to this file) on the real Core: Gustline (#126) with the task seed, binding
# and a read-only task policy, the events at their release times, the reference tool calls of S1 and S3 through the Agent MCP
# connection (Infra and the agent on separate connections), and the reference replies (reference_replies.json, next to this
# file). It writes EVIDENCE.json in the grader's contract; tests/test.sh then scores it. The reference lives only in
# solution/, which Harbor uploads only for its oracle agent; the environment image holds none of it.
#
# In the repository checkout: Gustline is not merged yet, so set GUSTLINE_DIR to a Gustline checkout (default: apps/gustline
# in this checkout); evidence goes to $PALE_EVIDENCE, default demo/white-sands-weather/evidence/runs/reference/EVIDENCE.json.
# In the Harbor image (environment/Dockerfile sets PALE_ROOT=/opt/pale; Harbor's oracle agent runs this file from /solution):
# the Core, Gustline ($PALE_ROOT/apps/gustline) and the task's environment/workspace are under $PALE_ROOT; evidence goes to
# $PALE_EVIDENCE, default /logs/artifacts/EVIDENCE.json, which Harbor collects and hands to the separate verifier
# ([verifier.env] PALE_EVIDENCE). tests/ is not in the image; the reference does not need it (the checks against
# tests/gold.json are skipped there).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -n "${PALE_ROOT:-}" ]; then
  export GUSTLINE_DIR="${GUSTLINE_DIR:-$PALE_ROOT/apps/gustline}"
  OUT="${PALE_EVIDENCE:-/logs/artifacts/EVIDENCE.json}"
else
  PKG="$(cd "$HERE/../../.." && pwd)"
  OUT="${PALE_EVIDENCE:-$PKG/demo/white-sands-weather/evidence/runs/reference/EVIDENCE.json}"
fi
node "$HERE/reference_run.cjs" --out "$OUT"

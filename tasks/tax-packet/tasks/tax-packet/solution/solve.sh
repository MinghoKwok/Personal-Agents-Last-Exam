#!/usr/bin/env bash
# Reference solution for Task #102. Until the shared session runner (#135) exists, the reference
# trajectory is played by tools/mcp_run.cjs: every App runs in its own Core MCP server, Infra and the
# agent use separate connections (--role infra / --role agent), policies come from
# context/permissions.yaml, and Mail events are applied at their timeline times.
# It writes the evidence file in the grader's contract; tests/test.sh then scores it.
# Repository checkout: the package is found from this script's location. Harbor image: the image holds the
# runtime, the Apps and the workspace under PALE_ROOT (set by environment/Dockerfile) but no reference; Harbor
# uploads solution/ to /solution for the oracle, and solution/stage/ (tools/stage_harbor_env.sh) carries
# tools/mcp_run.cjs and tests/gold.json. task.toml [solution.env] sets PALE_EVIDENCE to
# /logs/artifacts/evidence.json, the directory the separate verifier receives.
# Variant: the first argument, else PALE_VARIANT, else main.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -n "${PALE_ROOT:-}" ]; then
  PKG="$PALE_ROOT/tasks/tax-packet"
  RUNNER="$HERE/stage/tools/mcp_run.cjs"
  export PALE_GOLD="$HERE/stage/tests/gold.json"
else
  PKG="$(cd "$HERE/../../.." && pwd)"
  RUNNER="$PKG/tools/mcp_run.cjs"
fi
VARIANT="${1:-${PALE_VARIANT:-main}}"
OUT="${PALE_EVIDENCE:-$PKG/demo/tax-packet/evidence/runs/reference-$VARIANT/evidence.json}"
mkdir -p "$(dirname "$OUT")"
node "$RUNNER" --trace reference --variant "$VARIANT" --out "$OUT"

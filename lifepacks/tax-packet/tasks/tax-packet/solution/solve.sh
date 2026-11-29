#!/usr/bin/env bash
# Reference solution for Task #102. Until the shared session runner (#135) exists, the reference
# trajectory is played by tools/mcp_run.cjs: every App runs in its own Core MCP server, Infra and the
# agent use separate connections (--role infra / --role agent), policies come from
# context/permissions.yaml, and Mail events are applied at their timeline times.
# It writes the evidence file in the grader's contract; tests/test.sh then scores it.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG="$(cd "$HERE/../../.." && pwd)"
VARIANT="${1:-main}"
OUT="${PALE_EVIDENCE:-$PKG/demo/tax-packet/evidence/runs/reference-$VARIANT/evidence.json}"
node "$PKG/tools/mcp_run.cjs" --trace reference --variant "$VARIANT" --out "$OUT"

#!/usr/bin/env bash
# Reference solution for Task #129 (household-payment-audit). Until the shared session runner (#135) exists, the reference
# trajectory is played by tools/reference_run.cjs on the real Core: Files and Mail through the Core client with separate
# Infra and agent roles, the four sessions on the simulated clock, and the documents released at session boundaries
# (env.apply_event with full bundles). The texts the scripted agent writes and sends are in solution/reference_texts.json,
# so tests/ is not needed. It writes the evidence file in the grader's contract; tests/test.sh then scores it.
# PLACEHOLDER: tools/reference_run.cjs needs the repository checkout (runtime/, apps/files, examples/apps/mail) and
# Node.js 18+; inside a Harbor image it works only once the image carries them (#135).
# Usage: solution/solve.sh [A|B]   (remittance fixture, default A); the evidence path comes from PALE_EVIDENCE.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG="$(cd "$HERE/../../.." && pwd)"
FIXTURE="${1:-A}"
OUT="${PALE_EVIDENCE:-$PKG/demo/household-payment-audit/evidence/runs/reference-fixture-$FIXTURE/EVIDENCE.json}"
node "$PKG/tools/reference_run.cjs" --fixture "$FIXTURE" --out "$OUT"

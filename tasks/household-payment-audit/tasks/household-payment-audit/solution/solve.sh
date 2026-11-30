#!/usr/bin/env bash
# Reference solution for Task #129 (household-payment-audit). Until the shared session runner (#135) exists, the reference
# trajectory is played by reference_run.cjs (next to this script) on the real Core: Files and Mail through the Core client with separate
# Infra and agent roles, the four sessions on the simulated clock, and the documents released at session boundaries
# (env.apply_event with full bundles). The texts the scripted agent writes and sends are in reference_texts.json, also next
# to this script, so tests/ is not needed. Both stay in solution/, which Harbor uploads to /solution for the oracle only. It writes the evidence file in the grader's contract; tests/test.sh scores it.
# Needs Node.js 18+ and the repository layout (runtime/, apps/files, examples/apps/mail, the task's environment/workspace/):
# the repository checkout, or the Harbor image (environment/Dockerfile) at $PALE_ROOT=/opt/pale.
# Usage: solution/solve.sh [A|B]
#   Fixture (remittance variant): the argument, else $PALE_FIXTURE, else A. Under Harbor, task.toml [solution.env] sets
#   PALE_FIXTURE from the host's PALE_FIXTURE (default A), so `PALE_FIXTURE=B harbor run ...` plays fixture B.
#   Evidence: $PALE_EVIDENCE, else demo/household-payment-audit/evidence/runs/reference-fixture-<A|B>/EVIDENCE.json in the
#   package. Under Harbor, [solution.env] sets PALE_EVIDENCE=/logs/artifacts/EVIDENCE.json, which the separate verifier receives.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG="$(cd "$HERE/../../.." && pwd)"   # package root in the repository checkout (only for the default evidence path)
FIXTURE="${1:-${PALE_FIXTURE:-A}}"
OUT="${PALE_EVIDENCE:-$PKG/demo/household-payment-audit/evidence/runs/reference-fixture-$FIXTURE/EVIDENCE.json}"
echo "solve.sh: fixture $FIXTURE, evidence $OUT"
node "$HERE/reference_run.cjs" --fixture "$FIXTURE" --out "$OUT"   # finds the layout at $PALE_ROOT, else the checkout

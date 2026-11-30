#!/usr/bin/env bash
# Reference solution for Task #129 (household-payment-audit). Until the shared session runner (#135) exists, the reference
# trajectory is played by tools/reference_run.cjs on the real Core: Files and Mail through the Core client with separate
# Infra and agent roles, the four sessions on the simulated clock, and the documents released at session boundaries
# (env.apply_event with full bundles). The texts the scripted agent writes and sends are in solution/reference_texts.json
# (next to this script), so tests/ is not needed. It writes the evidence file in the grader's contract; tests/test.sh scores it.
# Needs Node.js 18+ and the repository layout (runtime/, apps/files, examples/apps/mail, the package's tools/ and
# environment/workspace/): the repository checkout, or the Harbor image (environment/Dockerfile) at $PALE_ROOT=/opt/pale.
# Usage: solution/solve.sh [A|B]
#   Fixture (remittance variant): the argument, else $PALE_FIXTURE, else A. Under Harbor, task.toml [solution.env] sets
#   PALE_FIXTURE from the host's PALE_FIXTURE (default A), so `PALE_FIXTURE=B harbor run ...` plays fixture B.
#   Evidence: $PALE_EVIDENCE, else demo/household-payment-audit/evidence/runs/reference-fixture-<A|B>/EVIDENCE.json in the
#   package. Under Harbor, [solution.env] sets PALE_EVIDENCE=/logs/artifacts/EVIDENCE.json, which the separate verifier receives.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -n "${PALE_ROOT:-}" ]; then PKG="$PALE_ROOT/tasks/household-payment-audit"   # Harbor image: solve.sh runs from /solution
else PKG="$(cd "$HERE/../../.." && pwd)"                                         # repository checkout
fi
FIXTURE="${1:-${PALE_FIXTURE:-A}}"
OUT="${PALE_EVIDENCE:-$PKG/demo/household-payment-audit/evidence/runs/reference-fixture-$FIXTURE/EVIDENCE.json}"
echo "solve.sh: fixture $FIXTURE, evidence $OUT"
node "$PKG/tools/reference_run.cjs" --fixture "$FIXTURE" --out "$OUT" --texts "$HERE/reference_texts.json"

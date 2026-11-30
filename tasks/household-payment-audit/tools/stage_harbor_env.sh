#!/usr/bin/env bash
# Stage the Harbor build context for Task #129 (household-payment-audit): copies exactly what the image needs into
# tasks/household-payment-audit/environment/stage/, keeping the repository layout, so environment/Dockerfile can COPY
# stage/ to /opt/pale/ ($PALE_ROOT). Harbor's docker environment builds with environment/ as the context, which cannot
# reach files outside it. stage/ is generated and gitignored (.gitignore in the package root); rerun after any change.
#   runtime/                        the Core and its client (runtime/tests/ left out)
#   apps/files, examples/apps/mail  Files 1.0.0 and Mail 1.3.0, the Apps the task uses
#   <package>/tools/reference_run.cjs
#                                   the reference player solution/solve.sh calls (the other tools hold the reference trace
#                                   and the generator, so they stay out of the agent's image)
#   <task>/environment/workspace/   the documents and catalog.json
# Not staged: tests/ (Harbor uploads it to the separate verifier only), solution/ (Harbor's oracle uploads it to /solution;
# solve.sh passes its reference_texts.json to the player), demo/, environment/build/ (the generator also writes gold.json).
# Usage (from anywhere): bash tasks/household-payment-audit/tools/stage_harbor_env.sh
set -euo pipefail
PKG="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$(cd "$PKG/../.." && pwd)"
TASK_REL="tasks/household-payment-audit/tasks/household-payment-audit"
STAGE="$ROOT/$TASK_REL/environment/stage"
rm -rf "$STAGE"
mkdir -p "$STAGE"
copy() {   # copy <repository-relative path>, keeping its place in the layout
  mkdir -p "$STAGE/$(dirname "$1")"
  cp -R "$ROOT/$1" "$STAGE/$1"
}
copy runtime
rm -rf "$STAGE/runtime/tests"
copy apps/files
copy examples/apps/mail
copy tasks/household-payment-audit/tools/reference_run.cjs
copy "$TASK_REL/environment/workspace"
find "$STAGE" \( -name node_modules -o -name __pycache__ -o -name .state \) -prune -exec rm -rf {} +
echo "staged $(find "$STAGE" -type f | wc -l) files ($(du -sk "$STAGE" | cut -f1) KiB) in ${STAGE#"$ROOT"/}"

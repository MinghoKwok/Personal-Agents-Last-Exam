#!/usr/bin/env bash
# Stage the Harbor build context for Task #129 (household-payment-audit): copies exactly what the image needs into
# tasks/household-payment-audit/environment/stage/, keeping the repository layout, so environment/Dockerfile can COPY
# stage/ to /opt/pale/ ($PALE_ROOT). Harbor's docker environment builds with environment/ as the context, which cannot
# reach files outside it. stage/ is generated and gitignored (.gitignore in the package root); rerun after any change.
#   runtime/                        the Core and its client (runtime/tests/ left out)
#   apps/files, examples/apps/mail  Files 1.0.0 and Mail 1.3.0, the Apps the task uses
#   <task>/environment/workspace/   the documents and catalog.json
# Nothing of the answer is staged: not tests/ (Harbor uploads it to the separate verifier only), not solution/ (the reference
# player and texts; Harbor's oracle uploads it to /solution), not tools/ (the reference trace), not demo/, not
# environment/build/ (the generator also writes gold.json). HARBOR.md has the check on the built image.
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
copy "$TASK_REL/environment/workspace"
find "$STAGE" \( -name node_modules -o -name __pycache__ -o -name .state \) -prune -exec rm -rf {} +
echo "staged $(find "$STAGE" -type f | wc -l) files ($(du -sk "$STAGE" | cut -f1) KiB) in ${STAGE#"$ROOT"/}"

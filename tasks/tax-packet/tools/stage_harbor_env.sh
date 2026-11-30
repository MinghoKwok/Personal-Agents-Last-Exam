#!/usr/bin/env bash
# Stage what Harbor needs, in three gitignored directories of the task (tasks/tax-packet/ in the package):
#   environment/stage/  the agent environment image; environment/Dockerfile copies it to /opt/pale/ (PALE_ROOT), keeping
#                       the repository layout under it. Nothing that encodes the reference answer goes here.
#   solution/stage/     the reference: tools/mcp_run.cjs (it holds the reference trace) and tests/gold.json (its totals).
#                       Harbor uploads solution/ to /solution for the oracle only, and solution/solve.sh runs them from there.
#   tests/stage/        the separate verifier image; tests/Dockerfile copies it to / so that the two seeded Files records
#                       the grader reads by task-relative path (environment/workspace/files/seed.json and catalog.json,
#                       tests/test_outcomes.py) sit next to /tests as they do in the repository.
# Run it before `harbor run` (or `docker build`) whenever the runtime, the Apps or the package change.
#
# environment/stage/ (paths relative to the repository root):
#   LICENSE, runtime/ (only what tools/mcp_run.cjs and runtime/mcp-server.cjs load: package.json, client.cjs,
#   mcp-server.cjs, core/, contracts/, profiles/, registrations/), apps/files and examples/apps/mail (the two repository
#   Apps the reference uses, REGISTRY in tools/mcp_run.cjs), apps.registry.json reduced to those two Apps (the runtime
#   loads every App a registry lists), and from the package: context/permissions.yaml, context/timeline.yaml,
#   environment/registry.json, environment/apps/ (cpa-portal, issuer-docs) and environment/workspace/.
# Not in the agent image: tools/ (mcp_run.cjs holds the reference trace), tests/ (the grader and gold.json; tests/Dockerfile
# builds the verifier image), solution/, context/user/, the generators and every other repository file.
set -euo pipefail
PKG="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="$(cd "$PKG/../.." && pwd)"
TASK="$PKG/tasks/tax-packet"
REL_PKG="${PKG#"$REPO"/}"
REL_TASK="$REL_PKG/tasks/tax-packet"
STAGE="$TASK/environment/stage"
VSTAGE="$TASK/tests/stage"
SSTAGE="$TASK/solution/stage"

rm -rf "$STAGE" "$VSTAGE" "$SSTAGE"
mkdir -p "$STAGE" "$VSTAGE/environment/workspace/files" "$SSTAGE/tools" "$SSTAGE/tests"
cp "$PKG/tools/mcp_run.cjs" "$SSTAGE/tools/"
cp "$TASK/tests/gold.json" "$SSTAGE/tests/"
cp "$TASK/environment/workspace/files/seed.json" "$TASK/environment/workspace/files/catalog.json" \
  "$VSTAGE/environment/workspace/files/"
copy() {   # copy repository-relative paths into the stage, keeping their layout
  (cd "$REPO" && tar --exclude=__pycache__ --exclude='*.pyc' --exclude=node_modules --exclude=.state -cf - "$@") \
    | (cd "$STAGE" && tar -xf -)
}
copy LICENSE runtime/package.json runtime/client.cjs runtime/mcp-server.cjs \
  runtime/core runtime/contracts runtime/profiles runtime/registrations \
  apps/files examples/apps/mail
copy "$REL_TASK/context/permissions.yaml" "$REL_TASK/context/timeline.yaml" \
  "$REL_TASK/environment/registry.json" "$REL_TASK/environment/apps" "$REL_TASK/environment/workspace"
python3 -I -B - "$REPO/apps.registry.json" "$STAGE/apps.registry.json" <<'PY'
import json, sys
src, dst = sys.argv[1], sys.argv[2]
reg = json.load(open(src, encoding="utf-8"))
reg["apps"] = [a for a in reg["apps"] if a["app_id"] in ("mail", "files")]
assert sorted(a["app_id"] for a in reg["apps"]) == ["files", "mail"], reg["apps"]
with open(dst, "w", encoding="utf-8") as fh:
    json.dump(reg, fh, indent=2)
    fh.write("\n")
PY
echo "staged $(find "$STAGE" -type f | wc -l) files ($(du -sh "$STAGE" | cut -f1)) in ${STAGE#"$REPO"/}"
echo "staged $(find "$SSTAGE" -type f | wc -l) files in ${SSTAGE#"$REPO"/}"
echo "staged $(find "$VSTAGE" -type f | wc -l) files in ${VSTAGE#"$REPO"/}"

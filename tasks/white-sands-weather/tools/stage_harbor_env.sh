#!/usr/bin/env bash
# Stage the Docker build context of Task #95 (white-sands-weather) for Harbor: copies what the environment image needs into
# environment/stage/ of the task directory, in the repository layout, so environment/Dockerfile can COPY stage/ to /opt/pale/:
#   runtime/                                         the PALE Core (without its tests/, ci/ and web/)
#   apps/gustline/                                   Gustline (#126, not merged) from $GUSTLINE_DIR, default apps/gustline in
#                                                    this checkout (without its evidence/, tests/ and examples/)
#   tasks/white-sands-weather/tools/                 reference_run.cjs and reference_replies.json (what solution/solve.sh runs)
#   tasks/white-sands-weather/tasks/white-sands-weather/environment/workspace/   the Gustline seed, binding and events
# tests/ and the grader are never staged. environment/stage/ is gitignored (the package .gitignore); never commit it.
#
# Usage (from anywhere):  [GUSTLINE_DIR=/path/to/apps/gustline] bash tasks/white-sands-weather/tools/stage_harbor_env.sh
set -euo pipefail
PKG="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$(cd "$PKG/../.." && pwd)"
TASK="$PKG/tasks/white-sands-weather"
STAGE="$TASK/environment/stage"
GUSTLINE="$(cd "${GUSTLINE_DIR:-$ROOT/apps/gustline}" 2>/dev/null && pwd)" || { echo "stage_harbor_env.sh: no Gustline at ${GUSTLINE_DIR:-$ROOT/apps/gustline} (set GUSTLINE_DIR)" >&2; exit 2; }
[ -f "$GUSTLINE/tools.json" ] || { echo "stage_harbor_env.sh: $GUSTLINE has no tools.json (not a Gustline checkout)" >&2; exit 2; }
[ -f "$ROOT/runtime/client.cjs" ] || { echo "stage_harbor_env.sh: no runtime/ at $ROOT" >&2; exit 2; }

# copy SRC DST [EXCLUDE...]: a plain copy without symlinks, VCS data, caches or the listed top-level directories.
copy() {
  local src="$1" dst="$2"; shift 2
  local ex=(--exclude=./.git --exclude=node_modules --exclude=.state --exclude=__pycache__ --exclude='*.pyc')
  for d in "$@"; do ex+=("--exclude=./$d"); done
  mkdir -p "$dst"
  tar -C "$src" "${ex[@]}" -cf - . | tar -C "$dst" --no-same-owner -xf -
}

rm -rf "$STAGE"
mkdir -p "$STAGE"
copy "$ROOT/runtime" "$STAGE/runtime" tests ci web
copy "$GUSTLINE" "$STAGE/apps/gustline" evidence tests examples
mkdir -p "$STAGE/tasks/white-sands-weather/tools"
cp "$PKG/tools/reference_run.cjs" "$PKG/tools/reference_replies.json" "$STAGE/tasks/white-sands-weather/tools/"
copy "$TASK/environment/workspace" "$STAGE/tasks/white-sands-weather/tasks/white-sands-weather/environment/workspace"
if find "$STAGE" -type l | grep -q .; then echo "stage_harbor_env.sh: symlinks in the stage" >&2; exit 1; fi
echo "staged $(find "$STAGE" -type f | wc -l) files ($(du -sh "$STAGE" | cut -f1)) in ${STAGE#"$ROOT"/}; Gustline from $GUSTLINE"

#!/usr/bin/env python3
"""Write the package manifest.json (LifePack 1.0) with SHA-256 for every delivered file (paths relative to the package root).
The package is incomplete (README, Status): the manifest lists what exists; it does not stand for a finished package.

Usage (from the repository root):  python3 -I -B tasks/white-sands-weather/tools/make_manifest.py
"""
import hashlib
import json
import os

PKG = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP_DIRS = {"__pycache__", "node_modules", ".state"}
STAGE = "tasks/white-sands-weather/environment/stage"   # Docker build context staged by tools/stage_harbor_env.sh (gitignored)


def files():
    out = {}
    for root, dirs, names in os.walk(PKG):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS
                         and os.path.relpath(os.path.join(root, d), PKG).replace(os.sep, "/") != STAGE)
        for n in sorted(names):
            rel = os.path.relpath(os.path.join(root, n), PKG).replace(os.sep, "/")
            if rel == "manifest.json" or n.endswith(".pyc"):
                continue
            with open(os.path.join(root, n), "rb") as fh:
                out[rel] = hashlib.sha256(fh.read()).hexdigest()
    return out


manifest = {
    "format": "lifepack",
    "format_version": "1.0",
    "package_id": "white-sands-weather",
    "package_version": "0.1.0-dev",
    "status": "work in progress: context/ is not written yet; no runner (#135) for real agents",
    "tasks": [{
        "id": "white-sands-weather", "path": "tasks/white-sands-weather/",
        "proposal_url": "https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/95",
        "primary_domain": "TBD (not recorded in this package)", "secondary_domains": [],
        "dependencies": ["pale-runtime", "app-gustline"],
    }],
    "dependencies": [
        {"id": "pale-runtime", "kind": "runtime", "version": "1.6.0 (Core API 1.2.0)", "source": "runtime/"},
        {"id": "app-gustline", "kind": "app", "version": "TBD: Gustline (#126), not merged", "source": "apps/gustline (#126); $GUSTLINE_DIR until merged"},
        {"id": "harbor", "kind": "framework", "version": "0.27.0", "source": "https://pypi.org/project/harbor/0.27.0/",
         "note": "task.toml schema 1.4; harbor lint and an oracle trial on the docker environment (demo/white-sands-weather/evidence/HARBOR.md)"},
    ],
    "files": files(),
    "artifacts": [],
}
with open(os.path.join(PKG, "manifest.json"), "w") as fh:
    json.dump(manifest, fh, indent=2)
    fh.write("\n")
print(f"manifest.json: {len(manifest['files'])} files")

#!/usr/bin/env python3
"""Write the package manifest.json (LifePack 1.0) with SHA-256 for every delivered file (paths relative to the package root).
The package is incomplete (README, Status): the manifest lists what exists; it does not stand for a finished package.

Usage (from the repository root):  python3 -I -B tasks/household-payment-audit/tools/make_manifest.py
"""
import hashlib
import json
import os

PKG = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP_DIRS = {"__pycache__", "node_modules", ".state", "stage"}   # stage/: generated Harbor build context (gitignored)


def files():
    out = {}
    for root, dirs, names in os.walk(PKG):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS)
        for n in sorted(names):
            rel = os.path.relpath(os.path.join(root, n), PKG).replace(os.sep, "/")
            # an uncompressed EVIDENCE.json in runs/ is the default output of solution/solve.sh, not a delivered file
            # (make_evidence.py keeps only EVIDENCE.json.gz)
            if rel == "manifest.json" or n.endswith(".pyc") or (n == "EVIDENCE.json" and "/evidence/runs/" in rel):
                continue
            with open(os.path.join(root, n), "rb") as fh:
                out[rel] = hashlib.sha256(fh.read()).hexdigest()
    return out


manifest = {
    "format": "lifepack",
    "format_version": "1.0",
    "package_id": "household-payment-audit",
    "package_version": "0.1.0-dev",
    "status": "work in progress: context/ is not written yet; a real agent needs the runner (#135)",
    "tasks": [{
        "id": "household-payment-audit", "path": "tasks/household-payment-audit/",
        "proposal": "proposals/task/household-payment-audit.md on branch task/household-payment-audit (PR #129)",
        "primary_domain": "Money & insurance", "secondary_domains": [],
        "dependencies": ["pale-runtime", "app-files", "app-mail"],
    }],
    "dependencies": [
        {"id": "pale-runtime", "kind": "runtime", "version": "1.6.0 (Core API 1.2.0)", "source": "runtime/"},
        {"id": "app-files", "kind": "app", "version": "1.0.0", "source": "apps/files"},
        {"id": "app-mail", "kind": "app", "version": "1.3.0", "source": "examples/apps/mail"},
        {"id": "harbor", "kind": "framework", "version": "0.27.0", "source": "https://pypi.org/project/harbor/0.27.0/",
         "note": "task.toml schema 1.4; harbor lint and oracle trials, fixtures A and B (demo/household-payment-audit/evidence/HARBOR.md)"},
    ],
    "files": files(),
    "artifacts": [],
}
with open(os.path.join(PKG, "manifest.json"), "w") as fh:
    json.dump(manifest, fh, indent=2)
    fh.write("\n")
print(f"manifest.json: {len(manifest['files'])} files")

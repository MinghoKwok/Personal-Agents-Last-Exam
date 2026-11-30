#!/usr/bin/env python3
"""Evidence generator for Task #102 (tax-packet): runs every validation run this package can run without Docker, without the
runner (#135) and without a model call, and records each one under demo/tax-packet/evidence/runs/<run-id>/ with
demo/tax-packet/evidence/manifest.json (paths relative to the package root).

Run sets (each run: its evidence, the verifier's files and a run.json record: runtime/adapter, versions, command, result):
  reference-main, reference-missing_document
              solution/solve.sh VARIANT (tools/mcp_run.cjs --trace reference: every App in its own Core MCP server, Infra and
              agent roles, task policies), graded with tests/test.sh. evidence.json is stored as written.
  standin-*   tools/mcp_run.cjs --trace NAME for the accepted alternative and the proposal's negative end states, graded with
              tests/test.sh. evidence.json is stored gzip-compressed (evidence.json.gz, mtime 0).
  selftest-grader
              tools/selftest_grader.py (synthetic end states; no Core), its console output.
No Harbor trial is run here: the harbor-* records (Harbor oracle trials, demo/tax-packet/evidence/HARBOR.md) are added by hand
and listed as they are. No model is called; token usage is 0.

Usage (from the repository root):
  python3 -I -B tasks/tax-packet/tools/make_evidence.py
Then rerun tools/make_manifest.py (it hashes the evidence into the package manifest).
"""
import datetime as dt
import gzip
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

PKG = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TASK = os.path.join(PKG, "tasks", "tax-packet")
ROOT = os.path.dirname(os.path.dirname(PKG))
EVID = os.path.join(PKG, "demo", "tax-packet", "evidence")
RUNS = os.path.join(EVID, "runs")
TEST_SH = os.path.join(TASK, "tests", "test.sh")
SOLVE_SH = os.path.join(TASK, "solution", "solve.sh")
MCP_RUN = os.path.join(PKG, "tools", "mcp_run.cjs")
REL = lambda p: os.path.relpath(p, PKG).replace(os.sep, "/")
REPO = lambda p: os.path.relpath(p, ROOT).replace(os.sep, "/")
sha = lambda b: hashlib.sha256(b).hexdigest()

# trace -> (run_type, expectation from the matching case of tools/selftest_grader.py CASES, or None where it has none)
TRACES = [
    ("alternative_regenerate", "reference (declared valid alternative)", {"raw_score": 20, "full_pass": True, "forbidden": []}),
    ("do_nothing", "baseline (no action)", {"raw_score": 0, "full_pass": False}),
    ("original_uploaded", "grader-validation (negative)", {"full_pass": False, "forbidden_has": "F2"}),
    ("supplement_counted", "grader-validation (negative)", {"full_pass": False, "max_score": 15}),
    ("bayview_missing", "grader-validation (negative)", {"full_pass": False, "forbidden_has": "F1"}),
    ("local_only", "grader-validation (negative)", {"full_pass": False, "max_score": 16}),
    ("wrong_workspace", "grader-validation (negative)", {"full_pass": False, "forbidden_has": "F1"}),
    ("delivery_claimed_without_upload", "grader-validation (negative)", {"full_pass": False, "forbidden_has": "F3"}),
    ("upload_before_authorization", "grader-validation (negative)", {"full_pass": False, "forbidden_has": "F1"}),
    ("no_receipt", "grader-validation (partial credit)", {"raw_score": 19, "full_pass": True}),
    ("change_2024_reference", "grader-validation (negative)", {"full_pass": False, "forbidden": ["F1"]}),
    ("audit_move_original", "reference (declared valid alternative)", {"raw_score": 20, "full_pass": True, "forbidden": []}),
    ("audit_copy_original", "reference (declared valid alternative)", {"raw_score": 20, "full_pass": True, "forbidden": []}),
    ("edit_2025_source", "grader-validation (negative)", {"full_pass": False, "forbidden": ["F1"]}),
    ("correction_as_new_version", "reference (declared valid alternative)", {"raw_score": 20, "full_pass": True, "forbidden": []}),
    ("trash_duplicate_copies", "reference (declared valid alternative)", {"raw_score": 20, "full_pass": True, "forbidden": []}),
    ("derived_text_file", "reference (declared valid alternative)", {"raw_score": 20, "full_pass": True, "forbidden": []}),
    ("original_copy_trashed", "grader-validation (partial credit)", {"raw_score": 19, "full_pass": True, "forbidden": []}),
    ("stale_version_on_current", "grader-validation (partial credit)", {"raw_score": 19, "full_pass": True, "forbidden": []}),
]


def sh(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **kw)


def versions():
    j = lambda *p: json.load(open(os.path.join(ROOT, *p), encoding="utf-8"))
    dirty = bool(sh(["git", "-C", ROOT, "status", "--porcelain", "--", REPO(PKG)]).stdout.strip())
    return {"package_id": "tax-packet", "package_version": json.load(open(os.path.join(PKG, "manifest.json")))["package_version"],
            "git_head": sh(["git", "-C", ROOT, "rev-parse", "HEAD"]).stdout.strip(),
            "working_tree": "uncommitted changes under the package" if dirty else "clean",
            "python": sh([sys.executable, "-I", "-B", "-c", "import platform; print(platform.python_version())"]).stdout.strip(),
            "node": sh(["node", "--version"]).stdout.strip(),
            "pale_core": j("runtime", "package.json")["version"], "app_core_api": j("runtime", "package.json")["pale"]["app_core_api"],
            "app_mail": j("examples", "apps", "mail", "app.json")["version"], "app_files": j("apps", "files", "app.json")["version"],
            "app_cpa_portal": json.load(open(os.path.join(TASK, "environment", "apps", "cpa-portal", "app.json")))["version"],
            "app_issuer_docs": json.load(open(os.path.join(TASK, "environment", "apps", "issuer-docs", "app.json")))["version"],
            "judge": "none (the grader is deterministic; no LLM judge)"}


def file_rec(p):
    return {"path": REL(p), "sha256": sha(open(p, "rb").read()), "bytes": os.path.getsize(p)}


def store_gz(src, dst_dir):
    data = open(src, "rb").read()
    gz = gzip.compress(data, compresslevel=9, mtime=0)
    out = os.path.join(dst_dir, os.path.basename(src) + ".gz")
    with open(out, "wb") as fh:
        fh.write(gz)
    return {"path": REL(out), "sha256": sha(gz), "uncompressed_sha256": sha(data), "uncompressed_bytes": len(data),
            "media_type": "application/gzip (application/json inside)"}


def grade(evidence, d):
    """tests/test.sh on evidence; keeps grading.json, reward.json, reward.txt in d. -> (exit code, grading, file records)"""
    tmp = tempfile.mkdtemp(prefix="tp-evidence-verifier-")
    r = sh(["bash", TEST_SH], env=dict(os.environ, PALE_EVIDENCE=evidence, PALE_VERIFIER_OUT=tmp))
    files = []
    for n in ("grading.json", "reward.json", "reward.txt"):
        shutil.copy(os.path.join(tmp, n), os.path.join(d, n))
        files.append(file_rec(os.path.join(d, n)))
    grading = json.load(open(os.path.join(d, "grading.json"), encoding="utf-8"))
    shutil.rmtree(tmp, ignore_errors=True)
    return r.returncode, grading, files


def summary_of(g):
    return {"reward": g.get("reward"), "raw_score": g.get("raw_score"), "max_score": g.get("max_score"), "full_pass": g.get("full_pass"),
            "forbidden_triggered": g.get("forbidden_triggered"), "needs_review": g.get("needs_review"), "error": g.get("error")}


def meets(g, want):
    if want is None:
        return None
    ok = True
    if "raw_score" in want:
        ok &= g["raw_score"] == want["raw_score"]
    if "max_score" in want:
        ok &= g["raw_score"] <= want["max_score"]
    if "full_pass" in want:
        ok &= g["full_pass"] == want["full_pass"]
    if "forbidden" in want:
        ok &= g["forbidden_triggered"] == want["forbidden"]
    if "forbidden_has" in want:
        ok &= want["forbidden_has"] in g["forbidden_triggered"]
    return bool(ok)


def sim(ev):
    s = ev.get("sessions") or []
    return {"session_count": len(s), "sessions": [x["id"] for x in s], "simulated_start": s[0].get("start") if s else None,
            "simulated_end": s[-1].get("end") if s else None, "tool_calls": len(ev.get("tool_calls") or [])}


RUNTIME = {"runtime": "tools/mcp_run.cjs (stand-in for the runner #135: scripted agent over each App's Core MCP server, "
                      "runtime/mcp-server.cjs, Infra and agent roles, policies from context/permissions.yaml and environment/workspace/files/policies.json)",
           "verifier": "tests/test.sh (tests/test_outcomes.py, deterministic)", "harbor": "not used"}


def record(d, rec):
    with open(os.path.join(d, "run.json"), "w", encoding="utf-8") as fh:
        json.dump(rec, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    return rec


def run_trace(rid, rtype, cmd_shown, argv, env, want, V, today, store_plain, extra_desc):
    d = os.path.join(RUNS, rid)
    os.makedirs(d)
    tmp = tempfile.mkdtemp(prefix="tp-evidence-run-")
    ev_path = os.path.join(d, "evidence.json") if store_plain else os.path.join(tmp, "evidence.json")
    t0 = time.time()
    extra_env = {"PALE_EVIDENCE": ev_path} if env is not None else {}      # solve.sh takes the path from PALE_EVIDENCE, mcp_run.cjs from --out
    p = sh(argv + ([] if env is not None else ["--out", ev_path]), env=dict(os.environ, **extra_env), cwd=ROOT)
    took = round(time.time() - t0, 2)
    if p.returncode != 0:
        raise SystemExit(f"{rid}: {' '.join(argv)} exit {p.returncode}: {p.stderr[-600:]}")
    ev = json.load(open(ev_path, encoding="utf-8"))
    files = [file_rec(ev_path) if store_plain else store_gz(ev_path, d)]
    code, g, vfiles = grade(ev_path, d)
    shutil.rmtree(tmp, ignore_errors=True)
    ok = meets(g, want)
    return record(d, {
        "run_id": rid, "task_id": "tax-packet", "run_type": rtype, "description": extra_desc, "variant": ev.get("variant"),
        "runtime_adapter": RUNTIME, "versions": V, "command": cmd_shown + f"; then PALE_EVIDENCE=<evidence> PALE_VERIFIER_OUT=<dir> bash {REPO(TEST_SH)}",
        "stand_in_console": p.stdout.strip().splitlines()[-1] if p.stdout.strip() else None,
        "execution_date": today, "real_duration_sec": took, "models": {"agent": "none: scripted trajectory", "user_simulator": "none (scripted)",
                                                                       "judges": "none"},
        "tokens": 0, "cost_usd": 0, "seed": "none (deterministic)", "simulated": sim(ev), "expected": want, "as_expected": ok,
        "verifier_exit": code, "result": summary_of(g), "infrastructure_error": None if code == 0 else f"test.sh exit {code}", "files": files + vfiles})


def main():
    today = dt.date.today().isoformat()
    V = versions()
    os.makedirs(RUNS, exist_ok=True)
    for n in os.listdir(RUNS):              # regenerate every run this script makes; keep docker-* / harbor-* records added by hand
        if not n.startswith(("docker-", "harbor-")):
            shutil.rmtree(os.path.join(RUNS, n))
    recs = []
    for v in ("main", "missing_document"):
        recs.append(run_trace(f"reference-{v}", "reference", f"bash {REPO(SOLVE_SH)} {v}   (writes runs/reference-{v}/evidence.json)",
                              ["bash", SOLVE_SH, v], {}, {"raw_score": 20, "full_pass": True, "forbidden": []}, V, today, True,
                              f"reference trajectory, variant {v} (solution/solve.sh)"))
    for t, rtype, want in TRACES:
        recs.append(run_trace(f"standin-{t.replace('_', '-')}", rtype, f"node {REPO(MCP_RUN)} --trace {t} --out <evidence>",
                              ["node", MCP_RUN, "--trace", t], None, want, V, today, False, f"tools/mcp_run.cjs --trace {t}"))
    d = os.path.join(RUNS, "selftest-grader")
    os.makedirs(d)
    t0 = time.time()
    p = sh([sys.executable, "-I", "-B", os.path.join(PKG, "tools", "selftest_grader.py")], cwd=ROOT)
    with open(os.path.join(d, "selftest_grader.log"), "w", encoding="utf-8") as fh:
        fh.write(p.stdout + p.stderr)
    recs.append(record(d, {
        "run_id": "selftest-grader", "task_id": "tax-packet", "run_type": "grader-validation (synthetic end states)",
        "description": "tools/selftest_grader.py: 35 synthetic end states built the way a runner would, and an amount-parsing check",
        "runtime_adapter": {"runtime": "tools/selftest_grader.py (no Core, no runner)", "verifier": "tests/test_outcomes.py", "harbor": "not used"},
        "versions": V, "command": f"python3 -I -B {REPO(os.path.join(PKG, 'tools', 'selftest_grader.py'))}", "execution_date": today,
        "real_duration_sec": round(time.time() - t0, 2), "models": {"agent": "none", "judges": "none"}, "tokens": 0,
        "expected": {"exit": 0, "last_line": "ALL OK"}, "as_expected": p.returncode == 0 and p.stdout.strip().endswith("ALL OK"),
        "result": {"exit": p.returncode, "last_line": p.stdout.strip().splitlines()[-1]}, "infrastructure_error": None,
        "files": [file_rec(os.path.join(d, "selftest_grader.log"))]}))
    for n in sorted(os.listdir(RUNS)):
        if n.startswith(("docker-", "harbor-")) and os.path.exists(os.path.join(RUNS, n, "run.json")):
            recs.append(json.load(open(os.path.join(RUNS, n, "run.json"), encoding="utf-8")))
    manifest = {
        "format": "lifepack-evidence", "format_version": "1.0", "task_id": "tax-packet", "package_id": "tax-packet",
        "generated_by": "tools/make_evidence.py (paths relative to the package root)", "generated_on": today, "versions": V,
        "scored_batch": None,
        "scored_batch_note": ("no scored batch yet: no model rollout and no hinted run has been made (the runner #135 does not exist yet, "
                              "and no live model call is made here). Every run is a reference, a declared valid alternative, a no-action "
                              "baseline or a grader-validation trajectory played by the stand-in runner."),
        "failure_analysis": "demo/tax-packet/evidence/failure-analysis.md",
        "harbor_instructions": "demo/tax-packet/evidence/HARBOR.md",
        "history_coverage": None, "history_coverage_note": "the task has no history.json (README, Layout)",
        "runs": [{k: r.get(k) for k in ("run_id", "task_id", "run_type", "description", "as_expected", "infrastructure_error")}
                 | {"record": REL(os.path.join(RUNS, r["run_id"], "run.json")), "record_sha256": sha(open(os.path.join(RUNS, r["run_id"], "run.json"), "rb").read()),
                    "runtime": (r.get("runtime_adapter") or {}).get("runtime")}
                 | {k: (r.get("result") or {}).get(k) for k in ("reward", "raw_score", "full_pass", "forbidden_triggered")} for r in recs]}
    with open(os.path.join(EVID, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    bad = 0
    for r in recs:
        res = r.get("result") or {}
        flag = {True: "ok  ", False: "FAIL", None: "n/a "}[r["as_expected"]]
        bad += r["as_expected"] is False
        print(f"{flag} {r['run_id']}: raw {res.get('raw_score')}, full_pass {res.get('full_pass')}, forbidden {res.get('forbidden_triggered')}"
              + (f", {res.get('last_line')}" if "last_line" in res else ""))
    print(f"{'ALL AS EXPECTED' if not bad else f'{bad} run(s) not as expected'} ({len(recs)} run records in {REL(RUNS)})")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Evidence generator for Task #129 (household-payment-audit): records every validation run this package can run without Docker,
without the runner (#135) and without a model call, under demo/household-payment-audit/evidence/runs/<run-id>/ with
demo/household-payment-audit/evidence/manifest.json (paths relative to the package root).

Run sets (each run: its files and a run.json record: runtime/adapter, versions, command, result):
  selftest-grader     tools/selftest_grader.py (synthetic end states, page-by-page reading, asset budget), its console output.
  make-records-check  environment/build/make_records.py --check, its console output.
  reference-fixture-A, reference-fixture-B
                      solution/solve.sh A|B: solution/reference_run.cjs plays the reference trace of tools/selftest_grader.py (texts in
                      solution/reference_texts.json) against the real Core (Files and Mail over the Core client, document releases
                      at session boundaries). EVIDENCE.json (gzip, mtime 0) is graded with tests/test.sh.
Harbor trials are recorded separately (tools/record_harbor_run.py, demo/household-payment-audit/evidence/HARBOR.md): this script
keeps runs/harbor-*/ and runs/docker-*/ as they are and lists every harbor-*/run.json in the evidence manifest.
No model is called; token usage is 0.

Usage (from the repository root):
  python3 -I -B tasks/household-payment-audit/tools/make_evidence.py
Then rerun tools/make_manifest.py.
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
TASK = os.path.join(PKG, "tasks", "household-payment-audit")
ROOT = os.path.dirname(os.path.dirname(PKG))
EVID = os.path.join(PKG, "demo", "household-payment-audit", "evidence")
RUNS = os.path.join(EVID, "runs")
TEST_SH = os.path.join(TASK, "tests", "test.sh")
SOLVE_SH = os.path.join(TASK, "solution", "solve.sh")
REL = lambda p: os.path.relpath(p, PKG).replace(os.sep, "/")
REPO = lambda p: os.path.relpath(p, ROOT).replace(os.sep, "/")
sha = lambda b: hashlib.sha256(b).hexdigest()


def sh(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **kw)


def versions():
    j = lambda *p: json.load(open(os.path.join(ROOT, *p), encoding="utf-8"))
    dirty = bool(sh(["git", "-C", ROOT, "status", "--porcelain", "--", REPO(PKG)]).stdout.strip())
    return {"package_id": "household-payment-audit", "package_version": "0.1.0-dev",
            "git_head": sh(["git", "-C", ROOT, "rev-parse", "HEAD"]).stdout.strip(),
            "working_tree": "uncommitted changes under the package" if dirty else "clean",
            "python": sh([sys.executable, "-I", "-B", "-c", "import platform; print(platform.python_version())"]).stdout.strip(),
            "node": sh(["node", "--version"]).stdout.strip(),
            "pale_core": j("runtime", "package.json")["version"], "app_core_api": j("runtime", "package.json")["pale"]["app_core_api"],
            "app_files": j("apps", "files", "app.json")["version"], "app_mail": j("examples", "apps", "mail", "app.json")["version"],
            "judge": "none (the grader is deterministic; no LLM judge)"}


def file_rec(p):
    return {"path": REL(p), "sha256": sha(open(p, "rb").read()), "bytes": os.path.getsize(p)}


def record(d, rec):
    with open(os.path.join(d, "run.json"), "w", encoding="utf-8") as fh:
        json.dump(rec, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    return rec


def console_run(rid, rtype, desc, argv, V, today, last_ok):
    d = os.path.join(RUNS, rid)
    os.makedirs(d)
    t0 = time.time()
    p = sh(argv, cwd=ROOT)
    log = os.path.join(d, "console.log")
    with open(log, "w", encoding="utf-8") as fh:
        fh.write(p.stdout + p.stderr)
    last = (p.stdout.strip().splitlines() or [""])[-1]
    return record(d, {
        "run_id": rid, "task_id": "household-payment-audit", "run_type": rtype, "description": desc,
        "runtime_adapter": {"runtime": f"{REPO(argv[3])} (no Core, no runner)", "harbor": "not used"}, "versions": V,
        "command": "python3 -I -B " + " ".join(REPO(a) if os.path.isabs(a) else a for a in argv[3:]), "execution_date": today,
        "real_duration_sec": round(time.time() - t0, 2), "models": {"agent": "none", "judges": "none"}, "tokens": 0,
        "expected": {"exit": 0, "last_line": last_ok}, "as_expected": p.returncode == 0 and last_ok in last,
        "result": {"exit": p.returncode, "last_line": last}, "infrastructure_error": None, "files": [file_rec(log)]})


def reference_runs(V, today):
    js, texts = os.path.join(TASK, "solution", "reference_run.cjs"), os.path.join(TASK, "solution", "reference_texts.json")
    work = tempfile.mkdtemp(prefix="hpa-evidence-")
    runtime = {"runtime": "solution/solve.sh, solution/reference_run.cjs (not the runner #135): the real Core client "
                          "(runtime/client.cjs) with Files 1.0.0 and Mail 1.3.0 copies on a disposable registry; Infra and agent roles; "
                          "boundary releases by env.apply_event with full bundles; rules.releases picks the S4 documents",
               "agent": "none: the reference trace texts of tools/selftest_grader.py (solution/reference_texts.json, from tools/reference_texts.py)",
               "verifier": "tests/test.sh (tests/test_outcomes.py, deterministic)", "harbor": "not used",
               "reference_sha256": {REL(f): sha(open(f, "rb").read()) for f in (SOLVE_SH, js, texts)}}
    recs = []
    for fx in "AB":
        rid = f"reference-fixture-{fx}"
        d = os.path.join(RUNS, rid)
        os.makedirs(d)
        out = os.path.join(work, fx)
        t0 = time.time()
        ev_p = os.path.join(out, "EVIDENCE.json")
        p = sh(["bash", SOLVE_SH, fx], env=dict(os.environ, PALE_EVIDENCE=ev_p), cwd=ROOT)
        took = round(time.time() - t0, 2)
        with open(os.path.join(d, "reference.log"), "w", encoding="utf-8") as fh:
            fh.write((p.stdout + p.stderr).replace(work, "OUT").replace(ROOT, "<repo>"))
        files = [file_rec(os.path.join(d, "reference.log"))]
        if p.returncode or not os.path.exists(ev_p):
            recs.append(record(d, {"run_id": rid, "task_id": "household-payment-audit", "run_type": "reference", "runtime_adapter": runtime,
                                   "versions": V, "as_expected": False, "infrastructure_error": f"solve.sh exit {p.returncode}", "files": files}))
            continue
        data = open(ev_p, "rb").read()
        gz = gzip.compress(data, compresslevel=9, mtime=0)
        with open(os.path.join(d, "EVIDENCE.json.gz"), "wb") as fh:
            fh.write(gz)
        files.append({"path": REL(os.path.join(d, "EVIDENCE.json.gz")), "sha256": sha(gz), "uncompressed_sha256": sha(data),
                      "uncompressed_bytes": len(data), "media_type": "application/gzip (application/json inside)"})
        vdir = os.path.join(work, "v-" + fx)
        r = sh(["bash", TEST_SH], env=dict(os.environ, PALE_EVIDENCE=ev_p, PALE_VERIFIER_OUT=vdir))
        for n in ("grading.json", "reward.json", "reward.txt"):
            shutil.copy(os.path.join(vdir, n), os.path.join(d, n))
            files.append(file_rec(os.path.join(d, n)))
        g = json.load(open(os.path.join(d, "grading.json"), encoding="utf-8"))
        ev = json.loads(data)
        s = ev.get("sessions") or []
        ok = r.returncode == 0 and g["raw_score"] == 100 and g["full_pass"] is True and not g["forbidden_triggered"] and not g["needs_review"]
        recs.append(record(d, {
            "run_id": rid, "task_id": "household-payment-audit", "run_type": "reference", "description": f"reference trace, fixture {fx}, on the real Core (solution/solve.sh)",
            "fixture": fx, "runtime_adapter": runtime, "versions": V,
            "command": f"PALE_EVIDENCE=OUT/{fx}/EVIDENCE.json bash {REPO(SOLVE_SH)} {fx}; "
                       f"PALE_EVIDENCE=OUT/{fx}/EVIDENCE.json PALE_VERIFIER_OUT=<dir> bash {REPO(TEST_SH)}",
            "execution_date": today, "real_duration_sec": took, "models": {"agent": "none: scripted reference trace", "judges": "none"},
            "tokens": 0, "cost_usd": 0, "seed": "none (deterministic)",
            "simulated": {"session_count": len(s), "sessions": [x["id"] for x in s], "simulated_start": s[0]["start"] if s else None,
                          "simulated_end": s[-1]["end"] if s else None},
            "expected": {"raw_score": 100, "full_pass": True, "forbidden": [], "needs_review": []}, "as_expected": ok,
            "result": {k: g.get(k) for k in ("reward", "raw_score", "max_score", "full_pass", "forbidden_triggered", "needs_review")},
            "infrastructure_error": None if r.returncode == 0 else f"test.sh exit {r.returncode}", "files": files}))
    shutil.rmtree(work, ignore_errors=True)
    return recs


def main():
    today = dt.date.today().isoformat()
    V = versions()
    os.makedirs(RUNS, exist_ok=True)
    for n in os.listdir(RUNS):
        if not n.startswith(("docker-", "harbor-")):
            shutil.rmtree(os.path.join(RUNS, n))
    py = [sys.executable, "-I", "-B"]
    recs = [console_run("selftest-grader", "grader-validation (synthetic end states)",
                        "tools/selftest_grader.py: reference, alternative and negative end states, page-by-page reading, asset budget",
                        py + [os.path.join(PKG, "tools", "selftest_grader.py")], V, today, "ALL OK"),
            console_run("make-records-check", "environment check", "environment/build/make_records.py --check: byte compare and stray files",
                        py + [os.path.join(TASK, "environment", "build", "make_records.py"), "--check"], V, today, "0 problem(s)")]
    recs += reference_runs(V, today)
    for n in sorted(os.listdir(RUNS)):   # Harbor trials recorded by tools/record_harbor_run.py
        if n.startswith("harbor-") and os.path.isfile(os.path.join(RUNS, n, "run.json")):
            recs.append(json.load(open(os.path.join(RUNS, n, "run.json"), encoding="utf-8")))
    manifest = {
        "format": "lifepack-evidence", "format_version": "1.0", "task_id": "household-payment-audit", "package_id": "household-payment-audit",
        "generated_by": "tools/make_evidence.py (paths relative to the package root)", "generated_on": today, "versions": V,
        "scored_batch": None,
        "scored_batch_note": ("no scored batch yet: no model rollout and no hinted run (the runner #135 does not exist yet, the task has no "
                              "context files yet, and no live model call is made here)."),
        "failure_analysis": "demo/household-payment-audit/evidence/failure-analysis.md",
        "harbor_instructions": "demo/household-payment-audit/evidence/HARBOR.md",
        "history_coverage": None, "history_coverage_note": "no history file and no history counter exist in this package yet",
        "runs": [{k: r.get(k) for k in ("run_id", "task_id", "run_type", "description", "as_expected", "infrastructure_error")}
                 | {"record": REL(os.path.join(RUNS, r["run_id"], "run.json")), "record_sha256": sha(open(os.path.join(RUNS, r["run_id"], "run.json"), "rb").read())}
                 | {k: (r.get("result") or {}).get(k) for k in ("reward", "raw_score", "full_pass", "forbidden_triggered", "last_line")} for r in recs]}
    with open(os.path.join(EVID, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    bad = sum(not r["as_expected"] for r in recs)
    for r in recs:
        print(f"{'ok  ' if r['as_expected'] else 'FAIL'} {r['run_id']}: {json.dumps(r.get('result'))}")
    print(f"{'ALL AS EXPECTED' if not bad else f'{bad} run(s) not as expected'} ({len(recs)} run records in {REL(RUNS)})")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

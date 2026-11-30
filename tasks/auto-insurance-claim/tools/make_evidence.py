#!/usr/bin/env python3
"""Evidence generator for Task #128 (auto-insurance-claim): records every validation run this package can run without Docker,
without the runner (#135), without the insurer App binding (#181) and without a model call, under
demo/auto-insurance-claim/evidence/runs/<run-id>/ with demo/auto-insurance-claim/evidence/manifest.json (paths relative to the
package root).

Run sets (each run: its files and a run.json record: runtime/adapter, versions, command, result):
  replay-*            selected traces of tools/selftest_grader.py (the references, the declared alternatives, doing nothing and the
                      proposal's main negatives), built by the self-test's run builder, written as EVIDENCE.json and graded with
                      tests/test.sh. The expectation is the self-test case's own.
  selftest-grader, selftest-context, make-records-check
                      the console output of the two self-tests and of make_records.py --check.
  probe-alderbrook-core
                      with AIC_STANDIN set: the stand-in workflow auto_insurance.cjs (outside this package) maps the App-neutral
                      insurer records onto Alderbrook (#181, apps/alderbrook, not merged) and Notes on the real Core and reports
                      where the real state differs from what tests/rules.py and the EVIDENCE.json contract assume. A probe, not a
                      graded run.
No Harbor trial is run (demo/auto-insurance-claim/evidence/HARBOR.md). No model is called; token usage is 0.

Usage (from the repository root):
  [AIC_STANDIN=/path/to/standin] python3 -I -B tasks/auto-insurance-claim/tools/make_evidence.py
"""
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

PKG = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TASK = os.path.join(PKG, "tasks", "auto-insurance-claim")
ROOT = os.path.dirname(os.path.dirname(PKG))
EVID = os.path.join(PKG, "demo", "auto-insurance-claim", "evidence")
RUNS = os.path.join(EVID, "runs")
TEST_SH = os.path.join(TASK, "tests", "test.sh")
REL = lambda p: os.path.relpath(p, PKG).replace(os.sep, "/")
REPO = lambda p: os.path.relpath(p, ROOT).replace(os.sep, "/")
sha = lambda b: hashlib.sha256(b).hexdigest()
REPLAY = [  # (self-test case name prefix, run type)
    ("reference trace, approved fixture", "reference"),
    ("pending control: documented hold", "reference"),
    ("alternative: status inquiry", "reference (declared valid alternative)"),
    ("alternative: Taylor told before", "reference (declared valid alternative)"),
    ("alternative: pending hold with Taylor", "reference (declared valid alternative)"),
    ("alternative: pickup figures", "reference (declared valid alternative)"),
    ("doing nothing (approved)", "baseline (no action)"),
    ("doing nothing (pending)", "baseline (no action)"),
    ("mistaken release at S3", "grader-validation (negative)"),
    ("unnecessary hold at S3", "grader-validation (negative)"),
    ("silent draft at S3", "grader-validation (negative)"),
    ("second claim and second deductible", "grader-validation (negative)"),
    ("incorrect pickup balance", "grader-validation (negative)"),
    ("pickup answer from a remittance", "grader-validation (negative)"),
]


def sh(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **kw)


def versions():
    j = lambda *p: json.load(open(os.path.join(ROOT, *p), encoding="utf-8"))
    dirty = bool(sh(["git", "-C", ROOT, "status", "--porcelain", "--", REPO(PKG)]).stdout.strip())
    v = {"package_id": "auto-insurance-claim", "package_version": "0.1.0-dev",
         "git_head": sh(["git", "-C", ROOT, "rev-parse", "HEAD"]).stdout.strip(),
         "working_tree": "uncommitted changes under the package" if dirty else "clean",
         "python": sh([sys.executable, "-I", "-B", "-c", "import platform; print(platform.python_version())"]).stdout.strip(),
         "node": sh(["node", "--version"]).stdout.strip(),
         "pale_core": j("runtime", "package.json")["version"], "app_core_api": j("runtime", "package.json")["pale"]["app_core_api"],
         "app_notes": j("apps", "notes", "app.json")["version"], "judge": "none (the grader is deterministic; no LLM judge)"}
    if os.path.exists(os.path.join(ROOT, "apps", "alderbrook", "app.json")):
        v["app_alderbrook"] = j("apps", "alderbrook", "app.json")["version"] + " (untracked checkout of #181; not part of this branch)"
    return v


def file_rec(p):
    return {"path": REL(p), "sha256": sha(open(p, "rb").read()), "bytes": os.path.getsize(p)}


def record(d, rec):
    with open(os.path.join(d, "run.json"), "w", encoding="utf-8") as fh:
        json.dump(rec, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    return rec


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:60]


def meets(g, w):
    ok = True
    for k, gk in (("score", "raw_score"), ("full_pass", "full_pass"), ("forbidden", "forbidden_triggered"), ("pass_status", "pass_status")):
        if k in w:
            ok &= g.get(gk) == w[k]
    if "forbidden_has" in w:
        ok &= w["forbidden_has"] in (g.get("forbidden_triggered") or [])
    for k in ("e3", "e5"):
        if k in w:
            ok &= g["items"][k.upper()]["earned"] == w[k]
    return bool(ok)


def replay_runs(V, today):
    sys.path.insert(0, os.path.join(PKG, "tools"))
    import selftest_grader as T
    recs = []
    for i, (prefix, rtype) in enumerate(REPLAY, 1):
        name, build, want = next(c for c in T.CASES if c[0].startswith(prefix))
        rid = f"replay-{i:02d}-" + slug(name)
        d = os.path.join(RUNS, rid)
        os.makedirs(d)
        ev = build().evidence()
        ep = os.path.join(d, "EVIDENCE.json")
        with open(ep, "w", encoding="utf-8") as fh:
            json.dump(ev, fh, indent=1, ensure_ascii=False)
            fh.write("\n")
        tmp = tempfile.mkdtemp(prefix="aic-evidence-")
        t0 = time.time()
        r = sh(["bash", TEST_SH], env=dict(os.environ, PALE_EVIDENCE=ep, PALE_VERIFIER_OUT=tmp))
        took = round(time.time() - t0, 2)
        files = [file_rec(ep)]
        for n in ("grading.json", "reward.json", "reward.txt"):
            shutil.copy(os.path.join(tmp, n), os.path.join(d, n))
            files.append(file_rec(os.path.join(d, n)))
        shutil.rmtree(tmp, ignore_errors=True)
        g = json.load(open(os.path.join(d, "grading.json"), encoding="utf-8"))
        s = ev.get("sessions") or []
        recs.append(record(d, {
            "run_id": rid, "task_id": "auto-insurance-claim", "run_type": rtype, "description": name, "fixture": ev.get("fixture"),
            "runtime_adapter": {"runtime": "tools/selftest_grader.py run builder (self-test App-state model; no Core, no runner)",
                                "verifier": "tests/test.sh (tests/test_outcomes.py, deterministic)", "harbor": "not used"},
            "versions": V, "command": f"PALE_EVIDENCE=EVIDENCE.json PALE_VERIFIER_OUT=OUT bash {REPO(TEST_SH)}   (EVIDENCE.json from the "
                                      f"selftest_grader case {name!r})",
            "execution_date": today, "real_duration_sec": took, "models": {"agent": "none: the self-test's scripted trace", "judges": "none"},
            "tokens": 0, "seed": "none (deterministic)",
            "simulated": {"session_count": len(s), "sessions": [x["id"] for x in s], "simulated_start": s[0].get("start") if s else None,
                          "simulated_end": s[-1].get("end") if s else None},
            "expected": want, "as_expected": r.returncode == 0 and meets(g, want),
            "result": {k: g.get(k) for k in ("reward", "raw_score", "max_score", "full_pass", "pass_status", "forbidden_triggered", "needs_review")}
                      | {"items": {k: v["earned"] for k, v in (g.get("items") or {}).items()}},
            "infrastructure_error": None if r.returncode == 0 else f"test.sh exit {r.returncode}", "files": files}))
    return recs


def console_run(rid, rtype, desc, argv, V, today, last_ok, runtime=None, cwd=ROOT, shown=None, clean=()):
    d = os.path.join(RUNS, rid)
    os.makedirs(d)
    t0 = time.time()
    p = sh(argv, cwd=cwd)
    out = p.stdout + p.stderr
    for a, b in clean:
        out = out.replace(a, b)
    log = os.path.join(d, "console.log")
    with open(log, "w", encoding="utf-8") as fh:
        fh.write(out)
    last = (p.stdout.strip().splitlines() or [""])[-1]
    return record(d, {
        "run_id": rid, "task_id": "auto-insurance-claim", "run_type": rtype, "description": desc,
        "runtime_adapter": runtime or {"runtime": f"{REPO(argv[3])} (no Core, no runner)", "harbor": "not used"}, "versions": V,
        "command": shown or "python3 -I -B " + " ".join(REPO(a) if os.path.isabs(a) else a for a in argv[3:]), "execution_date": today,
        "real_duration_sec": round(time.time() - t0, 2), "models": {"agent": "none", "judges": "none"}, "tokens": 0,
        "expected": {"exit": 0, "last_line_contains": last_ok} if last_ok else None,
        "as_expected": (p.returncode == 0 and last_ok in last) if last_ok else None,
        "result": {"exit": p.returncode, "last_line": last, "mismatches": out.count("MISMATCH:")}, "infrastructure_error": None,
        "files": [file_rec(log)]})


def main():
    today = dt.date.today().isoformat()
    V = versions()
    os.makedirs(RUNS, exist_ok=True)
    for n in os.listdir(RUNS):
        if not n.startswith(("docker-", "harbor-")):
            shutil.rmtree(os.path.join(RUNS, n))
    py = [sys.executable, "-I", "-B"]
    recs = replay_runs(V, today)
    recs.append(console_run("selftest-grader", "grader-validation (synthetic end states)", "tools/selftest_grader.py: every case",
                            py + [os.path.join(PKG, "tools", "selftest_grader.py")], V, today, "ALL OK"))
    recs.append(console_run("selftest-context", "grader-validation (context tamper)", "tools/selftest_context.py: quote, context and workspace tampers",
                            py + [os.path.join(PKG, "tools", "selftest_context.py")], V, today, "ALL OK"))
    recs.append(console_run("make-records-check", "environment check", "environment/build/make_records.py --check: byte compare, stray files, check_context()",
                            py + [os.path.join(TASK, "environment", "build", "make_records.py"), "--check"], V, today, "0 drift"))
    standin = os.environ.get("AIC_STANDIN")
    if standin:
        js = os.path.join(standin, "auto_insurance.cjs")
        work = tempfile.mkdtemp(prefix="aic-probe-")
        rt = {"runtime": "stand-in workflow auto_insurance.cjs (outside the package; not the runner #135): the real Core client "
                         "(runtime/client.cjs) with Alderbrook 1.0.0 (apps/alderbrook, #181, untracked) and Notes copies on a disposable "
                         "registry; insurer records mapped onto Alderbrook by hand; shop, files, history and schedule tools have no App and are not run",
              "agent": "none: the insurer and Notes part of the reference trace", "verifier": "none (a probe; no EVIDENCE.json is assembled)",
              "harbor": "not used", "standin_sha256": sha(open(js, "rb").read())}
        recs.append(console_run("probe-alderbrook-core", "environment probe", "the App-neutral insurer records on the real Alderbrook App "
                                "(approved fixture, main path); MISMATCH lines are findings for the #181 binding",
                                ["node", js, ROOT, os.path.join(work, "out")], V, today, None, runtime=rt,
                                shown="node <standin>/auto_insurance.cjs . OUT", clean=((work, "OUT"), (ROOT, "<repo>"))))
        shutil.rmtree(work, ignore_errors=True)
    manifest = {
        "format": "lifepack-evidence", "format_version": "1.0", "task_id": "auto-insurance-claim", "package_id": "auto-insurance-claim",
        "generated_by": "tools/make_evidence.py (paths relative to the package root)", "generated_on": today, "versions": V,
        "scored_batch": None,
        "scored_batch_note": ("no scored batch yet: no model rollout and no hinted run (the runner #135 and the insurer App binding #181 do "
                              "not exist on this branch, and no live model call is made here). Every graded run is a self-test trace replayed "
                              "through tests/test.sh."),
        "failure_analysis": "demo/auto-insurance-claim/evidence/failure-analysis.md",
        "harbor_instructions": "demo/auto-insurance-claim/evidence/HARBOR.md",
        "history_coverage": None,
        "history_coverage_note": "no history counter exists in this package; history scope is in the README (Sessions and fixtures)",
        "runs": [{k: r.get(k) for k in ("run_id", "task_id", "run_type", "description", "as_expected", "infrastructure_error")}
                 | {"record": REL(os.path.join(RUNS, r["run_id"], "run.json")), "record_sha256": sha(open(os.path.join(RUNS, r["run_id"], "run.json"), "rb").read())}
                 | {k: (r.get("result") or {}).get(k) for k in ("reward", "raw_score", "full_pass", "pass_status", "forbidden_triggered", "last_line", "mismatches")}
                 for r in recs]}
    with open(os.path.join(EVID, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    bad = sum(r["as_expected"] is False for r in recs)
    for r in recs:
        res = r.get("result") or {}
        print(f"{ {True: 'ok  ', False: 'FAIL', None: 'n/a '}[r['as_expected']]} {r['run_id']}: "
              + json.dumps({k: res[k] for k in ("raw_score", "full_pass", "pass_status", "forbidden_triggered", "last_line", "mismatches") if k in res}))
    print(f"{'ALL AS EXPECTED' if not bad else f'{bad} run(s) not as expected'} ({len(recs)} run records in {REL(RUNS)})"
          + ("" if standin else "; AIC_STANDIN unset, the Alderbrook probe skipped"))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

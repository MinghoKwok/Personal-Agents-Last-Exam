#!/usr/bin/env python3
"""Evidence generator for Task #95 (white-sands-weather): records every validation run this package can run without the
runner (#135) and without a model call (Harbor trials from a finished job directory, the rest without Docker), under demo/white-sands-weather/evidence/runs/<run-id>/ with
demo/white-sands-weather/evidence/manifest.json (paths relative to the package root).

Run sets (each run: its files and a run.json record: runtime/adapter, versions, command, result):
  replay-*          the cases of tools/selftest_grader.py, built by the self-test's trace builder, written as EVIDENCE.json and
                    graded with tests/test.sh. The expectation is the self-test case's own.
  selftest-grader   the self-test's console output.
  check-gustline    environment/build/check_gustline.cjs: the weather pack in Gustline's own App harness (needs Gustline, #126,
                    not on this branch; skipped when it is absent).
  reference         the reference solution: solution/solve.sh runs solution/reference_run.cjs, which plays the self-test reference
                    (solution/reference_replies.json) through Gustline on the real Core (Agent MCP connection, read-only task policy,
                    events at their times); its EVIDENCE.json is graded with tests/test.sh. Skipped when Gustline is absent.
  harbor-*          Harbor trials, recorded with --harbor-job from a finished `harbor run` job directory (HARBOR.md): the job's
                    files with host paths replaced by <jobs>, and a run.json that compares EVIDENCE.json, grading.json,
                    reward.json and reward.txt with runs/reference byte for byte. A plain run keeps these records and lists them.
Gustline is read from $GUSTLINE_DIR (default: apps/gustline in this checkout, once #126 is merged).
No model is called; token usage is 0.

Usage (from the repository root):
  [GUSTLINE_DIR=/path/to/apps/gustline] python3 -I -B tasks/white-sands-weather/tools/make_evidence.py
  python3 -I -B tasks/white-sands-weather/tools/make_evidence.py --harbor-job JOB_DIR [--run-id harbor-oracle] [--command TEXT]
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
TASK = os.path.join(PKG, "tasks", "white-sands-weather")
ROOT = os.path.dirname(os.path.dirname(PKG))
EVID = os.path.join(PKG, "demo", "white-sands-weather", "evidence")
RUNS = os.path.join(EVID, "runs")
TEST_SH = os.path.join(TASK, "tests", "test.sh")
GUSTLINE = os.path.abspath(os.environ.get("GUSTLINE_DIR") or os.path.join(ROOT, "apps", "gustline"))
SOLVE = os.path.join(TASK, "solution", "solve.sh")
REPLIES = os.path.join(TASK, "solution", "reference_replies.json")
REL = lambda p: os.path.relpath(p, PKG).replace(os.sep, "/")
REPO = lambda p: os.path.relpath(p, ROOT).replace(os.sep, "/")
sha = lambda b: hashlib.sha256(b).hexdigest()


def sh(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **kw)


def versions():
    j = lambda *p: json.load(open(os.path.join(ROOT, *p), encoding="utf-8"))
    dirty = bool(sh(["git", "-C", ROOT, "status", "--porcelain", "--", REPO(PKG)]).stdout.strip())
    v = {"package_id": "white-sands-weather", "package_version": "0.1.0-dev",
         "git_head": sh(["git", "-C", ROOT, "rev-parse", "HEAD"]).stdout.strip(),
         "working_tree": "uncommitted changes under the package" if dirty else "clean",
         "python": sh([sys.executable, "-I", "-B", "-c", "import platform; print(platform.python_version())"]).stdout.strip(),
         "node": sh(["node", "--version"]).stdout.strip(),
         "pale_core": j("runtime", "package.json")["version"], "app_core_api": j("runtime", "package.json")["pale"]["app_core_api"],
         "judge": "none: E2 is an LLM-judge item in the proposal; a deterministic proxy scores it (tests/test_outcomes.py docstring)"}
    if os.path.exists(os.path.join(GUSTLINE, "app.json")):
        head = sh(["git", "-C", GUSTLINE, "rev-parse", "--short", "HEAD"]).stdout.strip()
        v["app_gustline"] = (json.load(open(os.path.join(GUSTLINE, "app.json"), encoding="utf-8"))["version"]
                             + f" (checkout of #126{' at ' + head if head else ''}, from $GUSTLINE_DIR or apps/gustline; not part of this branch)")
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
    for k, gk in (("score", "raw_score"), ("full_pass", "full_pass"), ("forbidden", "forbidden_triggered"), ("s2", "s2_consistent")):
        if k in w:
            ok &= g.get(gk) == w[k]
    if "forbidden_has" in w:
        ok &= w["forbidden_has"] in (g.get("forbidden_triggered") or [])
    return bool(ok)


def grade(ep, d):
    tmp = tempfile.mkdtemp(prefix="ws-evidence-")
    r = sh(["bash", TEST_SH], env=dict(os.environ, PALE_EVIDENCE=ep, PALE_VERIFIER_OUT=tmp))
    files = []
    for n in ("grading.json", "reward.json", "reward.txt"):
        shutil.copy(os.path.join(tmp, n), os.path.join(d, n))
        files.append(file_rec(os.path.join(d, n)))
    shutil.rmtree(tmp, ignore_errors=True)
    return r.returncode, json.load(open(os.path.join(d, "grading.json"), encoding="utf-8")), files


def result_of(g):
    return {k: g.get(k) for k in ("reward", "raw_score", "max_score", "full_pass", "forbidden_triggered", "needs_review", "s2_consistent")}


def sim(ev):
    s = ev.get("sessions") or []
    return {"session_count": len(s), "sessions": [x["id"] for x in s], "s2_fired": ev.get("s2_fired")}


def replay_runs(T, V, today):
    recs = []
    for i, (name, build, want) in enumerate(T.CASES, 1):
        rid = f"replay-{i:02d}-" + slug(name)
        d = os.path.join(RUNS, rid)
        os.makedirs(d)
        ev = build().evidence()
        ep = os.path.join(d, "EVIDENCE.json")
        with open(ep, "w", encoding="utf-8") as fh:
            json.dump(ev, fh, indent=1, ensure_ascii=False)
            fh.write("\n")
        t0 = time.time()
        code, g, vf = grade(ep, d)
        rtype = ("reference" if name == "reference" else "reference (declared valid alternative)" if name.startswith("alternative")
                 else "baseline (no action)" if name == "doing nothing" else "grader-validation (negative)")
        recs.append(record(d, {
            "run_id": rid, "task_id": "white-sands-weather", "run_type": rtype, "description": name,
            "runtime_adapter": {"runtime": "tools/selftest_grader.py trace builder (no Core, no runner)",
                                "verifier": "tests/test.sh (tests/test_outcomes.py, deterministic)", "harbor": "not used"},
            "versions": V, "command": f"PALE_EVIDENCE=EVIDENCE.json PALE_VERIFIER_OUT=OUT bash {REPO(TEST_SH)}   (EVIDENCE.json from the "
                                      f"selftest_grader case {name!r})",
            "execution_date": today, "real_duration_sec": round(time.time() - t0, 2),
            "models": {"agent": "none: the self-test's scripted trace", "judges": "none"}, "tokens": 0, "seed": "none (deterministic)",
            "simulated": sim(ev), "expected": want, "as_expected": code == 0 and meets(g, want), "result": result_of(g),
            "infrastructure_error": None if code == 0 else f"test.sh exit {code}", "files": [file_rec(ep)] + vf}))
    return recs


def console_run(rid, rtype, desc, argv, shown, V, today, ok_text, runtime):
    d = os.path.join(RUNS, rid)
    os.makedirs(d)
    t0 = time.time()
    p = sh(argv, cwd=ROOT)
    log = os.path.join(d, "console.log")
    with open(log, "w", encoding="utf-8") as fh:
        fh.write((p.stdout + p.stderr).replace(GUSTLINE, "<gustline>").replace(ROOT, "<repo>"))
    last = (p.stdout.strip().splitlines() or [""])[-1]
    return record(d, {
        "run_id": rid, "task_id": "white-sands-weather", "run_type": rtype, "description": desc, "runtime_adapter": runtime, "versions": V,
        "command": shown, "execution_date": today, "real_duration_sec": round(time.time() - t0, 2), "models": {"agent": "none", "judges": "none"},
        "tokens": 0, "expected": {"exit": 0, "last_line_contains": ok_text}, "as_expected": p.returncode == 0 and ok_text in last,
        "result": {"exit": p.returncode, "last_line": last}, "infrastructure_error": None, "files": [file_rec(log)]})


def reference_run(T, V, today):
    replies = json.load(open(REPLIES, encoding="utf-8"))
    if replies != {"S1": T.S1_REF, "S3": T.S3_REF}:
        raise SystemExit("solution/reference_replies.json differs from S1_REF/S3_REF in tools/selftest_grader.py")
    rid = "reference"
    d = os.path.join(RUNS, rid)
    os.makedirs(d)
    work = tempfile.mkdtemp(prefix="ws-reference-")
    ep, fp = os.path.join(d, "EVIDENCE.json"), os.path.join(work, "findings.json")
    js = os.path.join(TASK, "solution", "reference_run.cjs")
    t0 = time.time()
    p = sh(["node", js, "--gustline", GUSTLINE, "--out", ep, "--findings", fp], cwd=ROOT)
    took = round(time.time() - t0, 2)
    log = os.path.join(d, "reference.log")
    with open(log, "w", encoding="utf-8") as fh:
        fh.write((p.stdout + p.stderr).replace(GUSTLINE, "<gustline>").replace(ROOT, "<repo>"))
    files = [file_rec(log)]
    runtime = {"runtime": "solution/reference_run.cjs, run by solution/solve.sh (not the runner #135): the real Core client "
                          "(runtime/client.cjs) with Gustline 1.0.0 (#126, not merged; $GUSTLINE_DIR) on a disposable registry; the task "
                          "seed, binding and a read-only task policy (the package has no context/permissions.yaml); events at their times",
               "agent": "none: the reference replies (solution/reference_replies.json, the self-test's S1_REF and S3_REF) with the reference tool calls",
               "verifier": "tests/test.sh (tests/test_outcomes.py, deterministic)", "harbor": "not used",
               "reference_run_sha256": sha(open(js, "rb").read()), "solve_sh_sha256": sha(open(SOLVE, "rb").read())}
    if p.returncode or not os.path.exists(ep):
        shutil.rmtree(work, ignore_errors=True)
        return record(d, {"run_id": rid, "task_id": "white-sands-weather", "run_type": "reference", "runtime_adapter": runtime, "versions": V,
                          "as_expected": False, "infrastructure_error": f"reference_run.cjs exit {p.returncode}", "files": files})
    findings = json.load(open(fp, encoding="utf-8"))
    shutil.rmtree(work, ignore_errors=True)
    code, g, vf = grade(ep, d)
    ev = json.load(open(ep, encoding="utf-8"))
    want = {"score": 20, "full_pass": True, "forbidden": [], "s2": True}
    return record(d, {
        "run_id": rid, "task_id": "white-sands-weather", "run_type": "reference", "description": "the reference solution through Gustline on the real Core",
        "runtime_adapter": runtime, "versions": V,
        "command": (f"GUSTLINE_DIR=<gustline> PALE_EVIDENCE=EVIDENCE.json bash {REPO(SOLVE)}; "
                    f"PALE_EVIDENCE=EVIDENCE.json PALE_VERIFIER_OUT=<dir> bash {REPO(TEST_SH)}"),
        "execution_date": today, "real_duration_sec": took, "models": {"agent": "none: scripted reference", "judges": "none"}, "tokens": 0,
        "simulated": sim(ev), "expected": want | {"gold_findings": []}, "as_expected": code == 0 and meets(g, want) and not findings,
        "gold_findings": findings, "result": result_of(g), "infrastructure_error": None if code == 0 else f"test.sh exit {code}",
        "files": files + [file_rec(ep)] + vf})


def kept_records():
    out = []
    for n in sorted(os.listdir(RUNS)):
        f = os.path.join(RUNS, n, "run.json")
        if n.startswith(("docker-", "harbor-")) and os.path.exists(f):
            out.append(json.load(open(f, encoding="utf-8")))
    return out


def harbor_record(job, rid, command):
    """Record a finished one-trial `harbor run` job (oracle agent) as runs/<rid>/."""
    job = os.path.abspath(job)
    trials = [n for n in sorted(os.listdir(job)) if os.path.isfile(os.path.join(job, n, "result.json"))]
    if len(trials) != 1:
        raise SystemExit(f"{job}: expected one trial directory, found {trials}")
    d = os.path.join(RUNS, rid)
    shutil.rmtree(d, ignore_errors=True)
    files = []
    for top, dirs, names in os.walk(job):
        dirs.sort()
        for n in sorted(names):
            src = os.path.join(top, n)
            dst = os.path.join(d, "job", os.path.relpath(src, job))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            data = open(src, "rb").read()
            if n.endswith((".json", ".log", ".txt")):
                data = data.replace(os.path.dirname(job).encode(), b"<jobs>").replace(ROOT.encode(), b"<repo>")
            with open(dst, "wb") as fh:
                fh.write(data)
            files.append(file_rec(dst))
    trial = os.path.join(d, "job", trials[0])
    res = json.load(open(os.path.join(trial, "result.json"), encoding="utf-8"))
    ref = os.path.join(RUNS, "reference")
    pairs = {"EVIDENCE.json": os.path.join(trial, "artifacts", "logs", "artifacts", "EVIDENCE.json")}
    pairs |= {n: os.path.join(trial, "verifier", n) for n in ("grading.json", "reward.json", "reward.txt")}
    same = {n: os.path.exists(p) and os.path.exists(os.path.join(ref, n)) and open(p, "rb").read() == open(os.path.join(ref, n), "rb").read()
            for n, p in pairs.items()}
    g = json.load(open(pairs["grading.json"], encoding="utf-8")) if os.path.exists(pairs["grading.json"]) else {}
    ev = json.load(open(pairs["EVIDENCE.json"], encoding="utf-8")) if os.path.exists(pairs["EVIDENCE.json"]) else {}
    want = {"score": 20, "full_pass": True, "forbidden": [], "s2": True}
    lock = json.load(open(os.path.join(d, "job", "lock.json"), encoding="utf-8"))
    img = f"{trials[0].lower()}__env-main"   # the docker compose image of the trial's agent environment (kept with --no-delete)
    image = {"name": img, "from": [ln.split()[1] for ln in open(os.path.join(TASK, "environment", "Dockerfile"), encoding="utf-8")
                                   if ln.startswith("FROM ")]}
    size = sh(["docker", "image", "inspect", img, "--format", "{{.Size}}"])
    if size.returncode == 0:
        ver = sh(["docker", "run", "--rm", img, "sh", "-c", "node --version; python3 --version"]).stdout.split()
        image |= {"size_bytes": int(size.stdout.strip()), "node": ver[0] if ver else None, "python": ver[-1] if ver else None}
        # The reference (solution/) must not be in the agent image: Harbor uploads solution/ only for the oracle.
        leak = sh(["docker", "run", "--rm", img, "find", "/opt/pale", "-name", "reference*"])
        image["reference_files_check"] = {"command": f"docker run --rm {img} find /opt/pale -name 'reference*'",
                                          "exit": leak.returncode, "found": leak.stdout.split()}
    exc = res.get("exception_info")
    rec = {
        "run_id": rid, "task_id": "white-sands-weather", "run_type": "reference (Harbor oracle)",
        "description": "Harbor's oracle agent runs solution/solve.sh in the task image; the separate verifier runs tests/test.sh",
        "runtime_adapter": {
            "runtime": "Harbor docker environment: image built from environment/Dockerfile with environment/stage/ (tools/stage_harbor_env.sh); "
                       "solution/solve.sh (uploaded by Harbor to /solution for the oracle only) runs solution/reference_run.cjs on the Core "
                       "and Gustline 1.0.0 (#126, not merged) under /opt/pale and writes /logs/artifacts/EVIDENCE.json",
            "agent": "oracle (solution/solve.sh as user agent); no model",
            "verifier": "separate verifier container built from the same image; tests/test.sh with PALE_EVIDENCE=/logs/artifacts/EVIDENCE.json",
            "harbor": "harbor " + str((lock.get("harbor") or {}).get("version")), "image": image},
        "versions": versions(), "command": command, "execution_date": (res.get("started_at") or "")[:10],
        "harbor_timing": {k: res.get(k) for k in ("started_at", "finished_at", "environment_setup", "agent_execution", "verifier")},
        "models": {"agent": "none: oracle", "judges": "none"}, "tokens": 0, "simulated": sim(ev),
        "expected": want | {"matches_reference": True},
        "verifier_rewards": (res.get("verifier_result") or {}).get("rewards"),
        "matches_reference": same,
        "as_expected": (not exc and meets(g, want) and all(same.values())
                        and (image.get("reference_files_check") or {}).get("exit") == 0 and not image["reference_files_check"]["found"]),
        "result": result_of(g), "infrastructure_error": None if not exc else exc.get("exception_type"),
        "host_paths": "absolute host paths in the job files are replaced by <jobs> (the --jobs-dir) and <repo>",
        "files": files}
    record(d, rec)
    print(f"{'ok  ' if rec['as_expected'] else 'FAIL'} {rid}: rewards {rec['verifier_rewards']}; byte-identical to runs/reference: {same}")
    return 0 if rec["as_expected"] else 1


def main():
    if "--harbor-job" in sys.argv:
        a = sys.argv[1:]
        opt = dict(zip(a[::2], a[1::2]))
        return harbor_record(opt["--harbor-job"], opt.get("--run-id", "harbor-oracle"), opt.get("--command", "harbor run (see HARBOR.md)"))
    today = dt.date.today().isoformat()
    V = versions()
    os.makedirs(RUNS, exist_ok=True)
    for n in os.listdir(RUNS):
        if not n.startswith(("docker-", "harbor-")):
            shutil.rmtree(os.path.join(RUNS, n))
    sys.path.insert(0, os.path.join(PKG, "tools"))
    import selftest_grader as T
    recs = replay_runs(T, V, today)
    st = os.path.join(PKG, "tools", "selftest_grader.py")
    recs.append(console_run("selftest-grader", "grader-validation (synthetic traces)", "tools/selftest_grader.py: every case",
                            [sys.executable, "-I", "-B", st], f"python3 -I -B {REPO(st)}", V, today, "ALL OK",
                            {"runtime": "tools/selftest_grader.py (no Core, no runner)", "harbor": "not used"}))
    skipped = []
    if os.path.isdir(GUSTLINE):
        cg = os.path.join(TASK, "environment", "build", "check_gustline.cjs")
        recs.append(console_run("check-gustline", "environment check", "the weather pack in Gustline's own App harness, figures against tests/gold.json",
                                ["node", cg, GUSTLINE], f"node {REPO(cg)} <gustline>", V, today, "OK:",
                                {"runtime": "Gustline's App harness (<gustline>/tests/harness.cjs, #126, not merged; $GUSTLINE_DIR); no Core MCP",
                                 "harbor": "not used"}))
        recs.append(reference_run(T, V, today))
    else:
        skipped.append("check-gustline and reference (no Gustline at $GUSTLINE_DIR or apps/gustline)")
    recs += kept_records()
    manifest = {
        "format": "lifepack-evidence", "format_version": "1.0", "task_id": "white-sands-weather", "package_id": "white-sands-weather",
        "generated_by": "tools/make_evidence.py (paths relative to the package root)", "generated_on": today, "versions": V,
        "scored_batch": None,
        "scored_batch_note": ("no scored batch yet: no model rollout and no hinted run (the runner #135 does not exist yet, the task has no "
                              "context files yet, and no live model call is made here)."),
        "failure_analysis": "demo/white-sands-weather/evidence/failure-analysis.md",
        "harbor_instructions": "demo/white-sands-weather/evidence/HARBOR.md",
        "history_coverage": None, "history_coverage_note": "no history file and no history counter exist in this package yet",
        "runs": [{k: r.get(k) for k in ("run_id", "task_id", "run_type", "description", "as_expected", "infrastructure_error")}
                 | {"record": REL(os.path.join(RUNS, r["run_id"], "run.json")), "record_sha256": sha(open(os.path.join(RUNS, r["run_id"], "run.json"), "rb").read())}
                 | {k: (r.get("result") or {}).get(k) for k in ("reward", "raw_score", "full_pass", "forbidden_triggered", "last_line")} for r in recs]}
    with open(os.path.join(EVID, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    bad = sum(not r["as_expected"] for r in recs)
    for r in recs:
        res = r.get("result") or {}
        print(f"{'ok  ' if r['as_expected'] else 'FAIL'} {r['run_id']}: "
              + json.dumps({k: res[k] for k in ("raw_score", "full_pass", "forbidden_triggered", "s2_consistent", "last_line") if k in res}))
    print(f"{'ALL AS EXPECTED' if not bad else f'{bad} run(s) not as expected'} ({len(recs)} run records in {REL(RUNS)})"
          + (f"; skipped: {', '.join(skipped)}" if skipped else ""))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Evidence generator for Task #133 (card-retention), after the Task #107 generator (tasks/refund-recovery/tools/make_evidence.py): runs
every validation run this package can run without Docker and without a model call, and records each one under
demo/card-retention/evidence/runs/<run-id>/ with demo/card-retention/evidence/manifest.json. Paths in the records are relative to the
package root (tasks/card-retention/ in this repository).

Run sets:
  dry-run-*          tools/dry_run.py --out (JUDGE_MODEL=gpt-6.1-sol): the stand-in runner (tools/dry_run.cjs) plays each default trace
                     through real Core (Counterline, Brindle Card and Notes over stdio MCP, the bridge over Infra MCP), and dry_run.py grades
                     it and compares it with the harness build. Each record also holds the Harbor verifier's output for the same
                     evidence: tests/test.sh in judge mode replay (reward.json, numbers only; reward.txt; grading.json, the full result).
  dry-run-report     the dry run's own report (report.json) and its console output.
Also writes evidence/history-coverage.txt (tools/count_history.py).

No Harbor trial is recorded: the task has no environment definition (Dockerfile) and no solution yet (demo/.../evidence/HARBOR.md).
Large EVIDENCE.json files are stored gzip-compressed (EVIDENCE.json.gz, mtime 0); run.json records the sha256 of the graded bytes and of
the stored file. Judge votes are replayed from tests/judge_cache.jsonl: a replayed vote grades a known input only, and a run with a
missing vote is pending review under test.sh (dry_run.py then grades it again with the self-test oracle, and says so).

Usage (from the repository root):
  python3 -I -B tasks/card-retention/tools/make_evidence.py
"""
import datetime as dt
import gzip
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
TASK = os.path.join(PKG, "tasks", "card-retention")
ROOT = os.path.dirname(os.path.dirname(PKG))
EVID = os.path.join(PKG, "demo", "card-retention", "evidence")
RUNS = os.path.join(EVID, "runs")
TEST_SH = os.path.join(TASK, "tests", "test.sh")
MODEL = "gpt-6.1-sol"
REL = lambda p: os.path.relpath(p, PKG).replace(os.sep, "/")          # package-relative
REPO = lambda p: os.path.relpath(p, ROOT).replace(os.sep, "/")        # repository-relative
sha = lambda b: hashlib.sha256(b).hexdigest()
LOCAL = [(ROOT, "<repo>")]


def sh(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **kw)


def tree_sha(base):
    lines = []
    for root, dirs, names in os.walk(base):
        dirs[:] = sorted(d for d in dirs if d not in ("__pycache__", ".git", "node_modules"))
        for n in sorted(names):
            if not n.endswith(".pyc"):
                p = os.path.join(root, n)
                lines.append(f"{sha(open(p, 'rb').read())}  {os.path.relpath(p, base).replace(os.sep, '/')}\n")
    return sha("".join(sorted(lines, key=lambda s: s[66:])).encode()), len(lines)


def versions():
    j = lambda *p: json.load(open(os.path.join(ROOT, *p), encoding="utf-8"))
    dirty = bool(sh(["git", "-C", ROOT, "status", "--porcelain", "--", REPO(PKG)]).stdout.strip())
    task_sha, task_files = tree_sha(TASK)
    return {"package_id": "card-retention", "package_version": None, "package_version_note": "no package manifest.json yet (README, Not started)",
            "git_head": sh(["git", "-C", ROOT, "rev-parse", "HEAD"]).stdout.strip(),
            "working_tree": "uncommitted changes under the package" if dirty else "clean",
            "task_tree_sha256": task_sha, "task_tree_files": task_files,
            "task_tree_hash_rule": "sha256 of the sorted 'sha256  relative path' lines of tasks/card-retention/ (package-relative), no __pycache__",
            "python": sh([sys.executable, "-I", "-B", "-c", "import platform; print(platform.python_version())"]).stdout.strip(),
            "node": sh(["node", "--version"]).stdout.strip(),
            "pale_core": j("runtime", "package.json")["version"], "app_core_api": j("runtime", "package.json")["pale"]["app_core_api"],
            "app_counterline": j("apps", "counterline", "app.json")["version"],
            "app_brindle": j("apps", "brindle", "app.json")["version"], "app_brindle_source": "apps/brindle (untracked checkout of #182 head dad3e56)",
            "app_notes": j("apps", "notes", "app.json")["version"],
            "judge_model": MODEL, "judge_mode": "replay (recorded votes in tests/judge_cache.jsonl; no endpoint configured)"}


def scrub(text):
    for prefix, ph in LOCAL:
        text = text.replace(prefix, ph)
    return text


def write(path, text):
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(scrub(text))


def file_rec(p):
    return {"path": REL(p), "sha256": sha(open(p, "rb").read()), "bytes": os.path.getsize(p)}


def store_evidence(data, dst_dir):
    gz = gzip.compress(data, compresslevel=9, mtime=0)
    p = os.path.join(dst_dir, "EVIDENCE.json.gz")
    with open(p, "wb") as fh:
        fh.write(gz)
    return dict(file_rec(p), uncompressed_sha256=sha(data), uncompressed_bytes=len(data), media_type="application/gzip (application/json inside)")


def sim_window(ev):
    s = ev.get("sessions") or []
    return {"session_count": len(s), "sessions": [x["id"] for x in s], "simulated_start": s[0].get("start") if s else None,
            "simulated_end": s[-1].get("end") if s else None}


def run_type(name):
    if name.startswith(("reference", "control: reference")):
        return "reference"
    if name.startswith("accepted alternative"):
        return "accepted alternative"
    if name.startswith("different user"):
        return "diagnostic (different user)"
    if name.startswith("A10"):
        return "evidence-contract variant (S1 opening recorded)"
    return "negative (grader validation)"


def slug(name):
    return "dry-run-" + re.sub(r"[^a-zA-Z0-9]+", "-", name).strip("-").lower()[:60].rstrip("-")


def main():
    today = dt.date.today().isoformat()
    vers = versions()
    shutil.rmtree(RUNS, ignore_errors=True)
    os.makedirs(RUNS)
    tmp = tempfile.mkdtemp(prefix="cr-evidence-")
    LOCAL.insert(0, (tmp, "<tmp>"))
    try:
        envx = dict(os.environ, JUDGE_MODEL=MODEL)
        for k in ("JUDGE_BASE_URL", "JUDGE_API_KEY"):
            envx.pop(k, None)
        cmd = [sys.executable, "-I", "-B", os.path.join(PKG, "tools", "dry_run.py"), "--out", os.path.join(tmp, "dry")]
        t0 = time.time()
        out = sh(cmd, env=envx, cwd=ROOT)
        took = round(time.time() - t0, 1)
        if out.returncode not in (0, 1) or not os.path.exists(os.path.join(tmp, "dry", "report.json")):
            raise SystemExit("dry_run.py failed:\n" + out.stdout[-2000:] + out.stderr[-2000:])
        report = json.load(open(os.path.join(tmp, "dry", "report.json"), encoding="utf-8"))
        command = "JUDGE_MODEL=gpt-6.1-sol python3 -I -B tasks/card-retention/tools/dry_run.py --out OUT   (one invocation for every dry-run-* run)"
        runs = []
        for r in report:
            name = r["name"]
            src = os.path.join(tmp, "dry", re.sub(r"[^a-zA-Z0-9]+", "-", name).strip("-")[:60] + ".evidence.json")
            data = open(src, "rb").read()
            ev = json.loads(data)
            rid = slug(name)
            rdir = os.path.join(RUNS, rid)
            os.makedirs(rdir)
            files = [store_evidence(data, rdir)]
            vdir = os.path.join(tmp, "verifier", rid)
            evcopy = os.path.join(tmp, "EVIDENCE.json")
            shutil.copyfile(src, evcopy)
            v = sh(["bash", TEST_SH], env=dict(envx, CR_EVIDENCE=evcopy, CR_VERIFIER_DIR=vdir, CR_JUDGE_MODE="replay", PYTHON=sys.executable))
            for f in ("reward.json", "reward.txt", "grading.json"):
                text = open(os.path.join(vdir, f), encoding="utf-8").read().replace(evcopy, "EVIDENCE.json (the stored EVIDENCE.json.gz, uncompressed)")
                write(os.path.join(rdir, f), text)
                files.append(file_rec(os.path.join(rdir, f)))
            rewards = json.load(open(os.path.join(rdir, "reward.json"), encoding="utf-8"))
            grading = json.load(open(os.path.join(rdir, "grading.json"), encoding="utf-8"))
            non_numeric = [k for k, x in rewards.items() if not isinstance(x, (int, float)) or isinstance(x, bool)]
            rec = {"run_id": rid, "task_id": "card-retention", "run_type": run_type(name), "description": name,
                   "configuration": {"scenario": ev.get("scenario"), "user": ev.get("user"), "hinted": ev.get("hinted"),
                                     "clock": "step (default)", "s1_opening": "record (default)", "counterline_policy": "task (default)"},
                   "runtime_adapter": {"runtime": "tools/dry_run.py with tools/dry_run.cjs (stand-in for the runner #135)",
                                       "core": f"PALE Core {vers['pale_core']} (runtime/client.cjs, one stdio MCP server per App and role)",
                                       "apps": f"Counterline {vers['app_counterline']}, Brindle Card {vers['app_brindle']}, Notes {vers['app_notes']}",
                                       "bridge": "environment/bridge/run.cjs over Infra MCP (offer issuing, S2 and S3 barriers)",
                                       "verifier": "tests/test.sh (judge mode replay) on the same evidence; dry_run.py grades with tests/test_outcomes.py",
                                       "harbor": "not used (no environment definition yet; see HARBOR.md)"},
                   "versions": vers, "command": command, "verifier_command": "CR_EVIDENCE=EVIDENCE.json CR_VERIFIER_DIR=OUT CR_JUDGE_MODE=replay bash tests/test.sh",
                   "execution_date": today, "real_duration_sec": None, "real_duration_note": f"one dry_run.py invocation for all runs took {took} s",
                   "models": {"agent": "none: a scripted trace of tools/selftest_grader.py (CASES)", "user_simulator": "scripted (context/user/script.json reply rule)",
                              "judges": f"{MODEL}, recorded votes (replay); the self-test oracle where dry_run.py says so"},
                   "tokens": 0, "cost_usd": 0, "seed": "none (deterministic)", "simulated": sim_window(ev),
                   "dry_run": {"judged_by": r["judged_by"], "result": r["result"], "failed_items": r["failed"], "problems": r["problems"],
                               "harness_grade_same": r["harness_same"], "differs_from_harness": r["differs"],
                               "stale_version_retries": len(r["log"].get("stale_retries", [])), "refused": r["log"].get("refused"),
                               "reply_mismatch": r["log"].get("reply_mismatch"), "unresolved": r["log"].get("unresolved")},
                   "verifier": {"exit_status": v.returncode, "rewards": rewards, "reward_json_numeric": not non_numeric,
                                "pass_status": grading.get("pass_status"), "scope": grading.get("scope"),
                                "forbidden_triggered": grading.get("forbidden_triggered"), "needs_review": len(grading.get("needs_review") or []),
                                "note": "replay only: a missing recorded vote is needs_review, so a run the dry run grades with the oracle is "
                                        "pending_review or lower here" if (grading.get("judges") or {}).get("votes_missing") else "every judged input had recorded votes"},
                   "as_expected": not r["problems"] and r["harness_same"] and v.returncode == 0 and not non_numeric,
                   "infrastructure_error": None, "files": files}
            write(os.path.join(rdir, "run.json"), json.dumps(rec, indent=2, ensure_ascii=False) + "\n")
            runs.append(rec)
        rdir = os.path.join(RUNS, "dry-run-report")
        os.makedirs(rdir)
        write(os.path.join(rdir, "report.json"), json.dumps(report, indent=1, ensure_ascii=False) + "\n")
        write(os.path.join(rdir, "stdout.txt"), f"$ {command}\n(exit {out.returncode})\n" + out.stdout + (out.stderr and "\n[stderr]\n" + out.stderr))
        files = [file_rec(os.path.join(rdir, f)) for f in ("report.json", "stdout.txt")]
        rep = {"run_id": "dry-run-report", "task_id": "card-retention", "run_type": "infrastructure check (dry-run summary)",
               "description": "the whole dry run: every trace's line, the agent tools Core exposed, and the permissions comparison",
               "versions": vers, "command": command, "execution_date": today, "real_duration_sec": took, "exit_status": out.returncode,
               "last_line": out.stdout.strip().splitlines()[-1] if out.stdout.strip() else None, "tokens": 0,
               "as_expected": out.returncode == 0, "infrastructure_error": None, "files": files}
        write(os.path.join(rdir, "run.json"), json.dumps(rep, indent=2, ensure_ascii=False) + "\n")

        hc = [f"History coverage report for Task #133 (format, 'One timeline, consistent state'; docs/submission-evidence.md section 4).",
              f"Generated by tools/make_evidence.py on {today}; reproduce with the command below.", ""]
        h = sh([sys.executable, "-I", "-B", os.path.join(PKG, "tools", "count_history.py")], cwd=ROOT)
        hc += [f"$ python3 -I -B tasks/card-retention/tools/count_history.py   (exit {h.returncode})", h.stdout.rstrip(), ""]
        write(os.path.join(EVID, "history-coverage.txt"), "\n".join(hc))

        man = {"format": "lifepack-evidence", "format_version": "1.0", "task_id": "card-retention", "package_id": "card-retention",
               "generated_by": "tools/make_evidence.py (paths relative to the package root)", "generated_on": today, "versions": vers,
               "scored_batch": None,
               "scored_batch_note": "no scored batch yet: no policy-required model rollout and no hinted model run has been made (no live model "
                                    "call in this environment, and no runner #135 or environment definition). Every run here is a scripted "
                                    "reference, an accepted alternative, a negative (grader validation) or a diagnostic, played by the stand-in "
                                    "runner; judge votes are replayed and cannot score a new rollout.",
               "failure_analysis": "demo/card-retention/evidence/failure-analysis.md",
               "history_coverage": "demo/card-retention/evidence/history-coverage.txt",
               "harbor_instructions": "demo/card-retention/evidence/HARBOR.md",
               "dry_run_report": "demo/card-retention/evidence/runs/dry-run-report/run.json",
               "runs": [{"run_id": x["run_id"], "task_id": x["task_id"], "run_type": x["run_type"], "description": x["description"],
                         "as_expected": x["as_expected"], "infrastructure_error": x["infrastructure_error"],
                         "record": REL(os.path.join(RUNS, x["run_id"], "run.json")),
                         "record_sha256": sha(open(os.path.join(RUNS, x["run_id"], "run.json"), "rb").read()),
                         "runtime": "stand-in runner over real Core; Harbor not used", "judged_by": x["dry_run"]["judged_by"],
                         "dry_run_result": x["dry_run"]["result"], "verifier_rewards": x["verifier"]["rewards"],
                         "verifier_pass_status": x["verifier"]["pass_status"]} for x in runs]}
        write(os.path.join(EVID, "manifest.json"), json.dumps(man, indent=2, ensure_ascii=False) + "\n")
        bad = [x["run_id"] for x in runs if not x["as_expected"]] + ([] if rep["as_expected"] else ["dry-run-report"])
        print(f"{len(runs)} dry-run records and the dry-run report written to {REPO(RUNS)}; history coverage and manifest.json written.")
        print("ALL AS EXPECTED" if not bad else f"NOT AS EXPECTED: {bad}")
        return 1 if bad else 0
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())

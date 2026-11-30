#!/usr/bin/env python3
"""Record a Harbor oracle job of Task #129 (household-payment-audit) as a run record under
demo/household-payment-audit/evidence/runs/harbor-oracle-fixture-<A|B>/ (paths relative to the package root).

Copies Harbor's job directory (one trial) without its lock files: the job's result.json, config.json and job.log under job/,
and the trial's result.json, config.json, trial.log, agent/oracle.txt, verifier/ outputs and artifacts/manifest.json under
trial/. The collected /logs/artifacts/EVIDENCE.json is stored gzipped (level 9, mtime 0) like the reference runs. The host
path of the jobs directory is replaced by <jobs> in the copied text files. run.json records the rewards and the byte
comparison with runs/reference-fixture-<A|B>/ (EVIDENCE.json uncompressed, grading.json, reward.json, reward.txt).
tools/make_evidence.py keeps harbor-* records and lists them in the evidence manifest.

Usage (from the repository root, after `harbor run ... --job-name <name>`; see demo/household-payment-audit/evidence/HARBOR.md):
  python3 -I -B tasks/household-payment-audit/tools/record_harbor_run.py <jobs-dir>/<job-name> A|B
"""
import datetime as dt
import gzip
import hashlib
import json
import os
import shutil
import subprocess
import sys

PKG = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RUNS = os.path.join(PKG, "demo", "household-payment-audit", "evidence", "runs")
REL = lambda p: os.path.relpath(p, PKG).replace(os.sep, "/")
sha = lambda b: hashlib.sha256(b).hexdigest()
JOB_FILES = ("result.json", "config.json", "job.log")
TRIAL_FILES = ("result.json", "config.json", "trial.log", "agent/oracle.txt", "artifacts/manifest.json", "verifier/grading.json",
               "verifier/reward.json", "verifier/reward.txt", "verifier/test-stdout.txt", "verifier/grader.log")


def file_rec(p):
    return {"path": REL(p), "sha256": sha(open(p, "rb").read()), "bytes": os.path.getsize(p)}


def main(job, fx):
    job = os.path.abspath(job)
    trials = [d for d in sorted(os.listdir(job)) if os.path.isdir(os.path.join(job, d))]
    if len(trials) != 1:
        sys.exit(f"expected one trial in {job}, found {trials}")
    trial = os.path.join(job, trials[0])
    jobs_dir = os.path.dirname(job)
    rid = f"harbor-oracle-fixture-{fx}"
    d = os.path.join(RUNS, rid)
    shutil.rmtree(d, ignore_errors=True)
    files = []
    for src_dir, names, sub in ((job, JOB_FILES, "job"), (trial, TRIAL_FILES, "trial")):
        for n in names:
            src = os.path.join(src_dir, n)
            if not os.path.exists(src):
                continue
            dst = os.path.join(d, sub, n)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with open(src, encoding="utf-8") as fh:
                text = fh.read().replace(jobs_dir, "<jobs>")
            with open(dst, "w", encoding="utf-8") as fh:
                fh.write(text)
            files.append(file_rec(dst))
    ev_src = os.path.join(trial, "artifacts", "logs", "artifacts", "EVIDENCE.json")
    data = open(ev_src, "rb").read()
    gz_p = os.path.join(d, "trial", "artifacts", "logs", "artifacts", "EVIDENCE.json.gz")
    os.makedirs(os.path.dirname(gz_p), exist_ok=True)
    gz = gzip.compress(data, compresslevel=9, mtime=0)
    with open(gz_p, "wb") as fh:
        fh.write(gz)
    files.append({"path": REL(gz_p), "sha256": sha(gz), "uncompressed_sha256": sha(data), "uncompressed_bytes": len(data),
                  "media_type": "application/gzip (application/json inside)"})

    ref = os.path.join(RUNS, f"reference-fixture-{fx}")
    cmp = {"EVIDENCE.json (uncompressed)": sha(data) == sha(gzip.decompress(open(os.path.join(ref, "EVIDENCE.json.gz"), "rb").read()))}
    for n in ("grading.json", "reward.json", "reward.txt"):
        cmp[n] = open(os.path.join(trial, "verifier", n), "rb").read() == open(os.path.join(ref, n), "rb").read()
    res = json.load(open(os.path.join(trial, "result.json"), encoding="utf-8"))
    rewards = (res.get("verifier_result") or {}).get("rewards") or {}
    t = lambda k: dt.datetime.fromisoformat(res[k].replace("Z", "+00:00"))
    phase = lambda k: round((dt.datetime.fromisoformat(res[k]["finished_at"].replace("Z", "+00:00"))
                             - dt.datetime.fromisoformat(res[k]["started_at"].replace("Z", "+00:00"))).total_seconds(), 2)
    oracle = open(os.path.join(trial, "agent", "oracle.txt"), encoding="utf-8").read()
    ok = (res.get("exception_info") is None and rewards.get("reward") == 1.0 and rewards.get("raw_score") == 100
          and rewards.get("full_pass") == 1 and rewards.get("forbidden_triggered") == 0 and rewards.get("verifier_error") == 0
          and oracle.startswith(f"solve.sh: fixture {fx},") and all(cmp.values()))
    harbor_v = subprocess.run(["harbor", "--version"], capture_output=True, text=True).stdout.strip() if shutil.which("harbor") else None
    rec = {
        "run_id": rid, "task_id": "household-payment-audit", "run_type": "harbor-oracle",
        "description": f"Harbor 0.27.0 trial with the oracle agent, fixture {fx}: solution/solve.sh in the task image, "
                       "tests/test.sh in the separate verifier container",
        "fixture": fx,
        "runtime_adapter": {"harbor": harbor_v or "harbor 0.27.0", "environment": "docker (Docker Engine 29.10.0, Compose v5.7.1)",
                            "image": "environment/Dockerfile on environment/stage/ (tools/stage_harbor_env.sh); "
                                     "python:3.12-slim with the node:20-bookworm-slim Node.js 20 binary; user agent; PALE_ROOT=/opt/pale",
                            "agent": "oracle: /solution/solve.sh (fixture from [solution.env] PALE_FIXTURE)",
                            "verifier": "separate: tests/test.sh on /logs/artifacts/EVIDENCE.json ([verifier.env] PALE_EVIDENCE)"},
        "command": f"PALE_FIXTURE={fx} HARBOR_TELEMETRY=0 harbor run -p tasks/household-payment-audit/tasks/household-payment-audit "
                   f"-a oracle -o <jobs> --job-name {os.path.basename(job)} --no-delete -n 1 -y",
        "execution_date": res["started_at"][:10], "real_duration_sec": round((t("finished_at") - t("started_at")).total_seconds(), 2),
        "phase_duration_sec": {k: phase(k) for k in ("environment_setup", "agent_execution", "verifier") if res.get(k)},
        "task_checksum": res.get("task_checksum"), "trial_name": res.get("trial_name"),
        "models": {"agent": "none: oracle (scripted reference trace)", "judges": "none"}, "tokens": 0, "cost_usd": 0,
        "expected": {"reward": 1.0, "raw_score": 100, "full_pass": True, "forbidden": [], "needs_review": [],
                     "identical_to": REL(ref)},
        "as_expected": ok,
        "result": {"reward": rewards.get("reward"), "raw_score": rewards.get("raw_score"), "max_score": rewards.get("max_score"),
                   "full_pass": bool(rewards.get("full_pass")), "forbidden_triggered": rewards.get("forbidden_triggered"),
                   "needs_review": rewards.get("needs_review"), "verifier_error": rewards.get("verifier_error"),
                   "exception": res.get("exception_info")},
        "byte_identical_to_reference": cmp,
        "oracle_log_vs_reference_log": "agent/oracle.txt differs from the reference run's reference.log in one line: without tests/ "
                                       "in the agent container the S4 releases come from solution/reference_texts.json, not "
                                       "rules.releases (same list)",
        "infrastructure_error": None if res.get("exception_info") is None else str(res["exception_info"])[:300],
        "files": files}
    with open(os.path.join(d, "run.json"), "w", encoding="utf-8") as fh:
        json.dump(rec, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    print(f"{'ok  ' if ok else 'FAIL'} {rid}: {json.dumps(rec['result'])} identical: {json.dumps(cmp)}")
    return 0 if ok else 1


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[2] not in ("A", "B"):
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1], sys.argv[2]))

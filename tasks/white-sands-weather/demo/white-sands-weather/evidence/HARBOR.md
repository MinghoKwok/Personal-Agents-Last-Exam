# Running white-sands-weather under Harbor

What runs where today. Paths are from the repository root unless stated. Harbor **0.27.0**, docker environment.

## The image

`environment/Dockerfile` (task directory `tasks/white-sands-weather/tasks/white-sands-weather/`) builds from `environment/stage/`, which `tasks/white-sands-weather/tools/stage_harbor_env.sh` fills in the repository layout (gitignored by the package `.gitignore`; never committed):

| In the image | From |
| --- | --- |
| `/opt/pale/runtime/` | `runtime/` (the PALE Core, without `tests/`, `ci/`, `web/`) |
| `/opt/pale/apps/gustline/` | Gustline (#126, not merged): `$GUSTLINE_DIR`, default `apps/gustline` (without `evidence/`, `tests/`, `examples/`) |
| `/opt/pale/tasks/white-sands-weather/tasks/white-sands-weather/environment/workspace/` | the Gustline seed, binding and events |

- Base: `python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016` (Python 3.12.16), with the Node binary copied from `node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0` (Node v20.20.2). Both are pinned by tag and digest: `harbor lint --select ALL` (rule `unpinned-image`) asks for digests. The build has no apt or npm step and needs no network: the Docker build containers here cannot resolve `deb.debian.org`, so `apt-get install python3` on the Node image failed.
- No reference in the image: `reference_run.cjs` and `reference_replies.json` live in `solution/`, which Harbor uploads to `/solution` only for its oracle agent; `stage_harbor_env.sh` refuses a stage with any `reference*` file. Checked on the built image of the recorded run: `docker run --rm white-sands-weather__xxbdz6y__env-main find /opt/pale -name 'reference*'` prints nothing (exit 0; `runs/harbor-oracle/run.json`, `runtime_adapter.image.reference_files_check`).
- Non-root user `agent` (`[agent] user`); `ENV PALE_ROOT=/opt/pale`; `/opt/pale` is owned by root and read-only for `agent`.
- `tests/` is not in the image. The task has no `tests/Dockerfile`, so Harbor builds the separate verifier from the same image and uploads `tests/` only there; that is why the image has python3 (`tests/test.sh` uses the standard library only).
- Image size: 315,233,286 bytes (315 MB, `docker image inspect`). Harbor's docker environment names the images after the compose project: `white-sands-weather__<trial>__env-main` (agent) and `white-sands-weather__<trial>__verifier__trial-main` (verifier).

## How the oracle trial runs (from Harbor 0.27.0's source)

1. Harbor builds the image with docker compose, build context `environment/`.
2. The oracle agent uploads `solution/` (`solve.sh`, `reference_run.cjs`, `reference_replies.json`) to `/solution` and runs `/solution/solve.sh` as `agent`, stdout to `/logs/agent/oracle.txt`. With `PALE_ROOT` set, `reference_run.cjs` uses the Core, Gustline and the task's `environment/workspace` under `/opt/pale` and `solve.sh` writes `EVIDENCE.json` to `$PALE_EVIDENCE`, default `/logs/artifacts/EVIDENCE.json`. `tests/gold.json` is absent there, so the served figures are not checked against it; the evidence is the same.
3. Harbor collects `/logs/artifacts/` into the trial's `artifacts/logs/artifacts/`, stops the agent container, starts the separate verifier container (`[verifier] environment_mode = "separate"`), uploads the artifacts back to `/logs/artifacts/` and `tests/` to `/tests`, and runs `tests/test.sh` with `[verifier.env] PALE_EVIDENCE=/logs/artifacts/EVIDENCE.json`. `/logs/verifier` is mounted from the trial's `verifier/`; Harbor reads `reward.json`.

## What was run here

```sh
export GUSTLINE_DIR=/path/to/apps/gustline       # a checkout of #126 (207194f)
bash tasks/white-sands-weather/tools/stage_harbor_env.sh
HARBOR_TELEMETRY=0 harbor run -p tasks/white-sands-weather/tasks/white-sands-weather -a oracle -e docker --no-delete \
  -o <jobs> --job-name white-sands-weather-oracle
python3 -I -B tasks/white-sands-weather/tools/make_evidence.py --harbor-job <jobs>/white-sands-weather-oracle \
  --command "<the two commands above>"
python3 -I -B tasks/white-sands-weather/tools/make_evidence.py
```

Result (`runs/harbor-oracle/`, 2026-11-30): one trial, no exception, reward **1.0**: `raw_score` 20 of 20, `full_pass` 1, `forbidden_triggered` 0, `needs_review` 0, `s2_consistent` 1, `verifier_error` 0. About 27 s wall time with a cached base image. `EVIDENCE.json`, `grading.json`, `reward.json` and `reward.txt` of the trial are byte-identical to `runs/reference/` (the reference solution run outside Docker on the host's Node v22): the evidence holds no wall-clock times or host paths, and the grader is deterministic.

`runs/harbor-oracle/job/` is Harbor's job directory as written (`result.json`, `config.json`, `lock.json`, `job.log`, and the trial's `result.json`, `trial.log`, `agent/oracle.txt`, `artifacts/`, `verifier/`), with absolute host paths replaced by `<jobs>` and `<repo>`; `run.json` records the comparison and the image.

Also run: `harbor lint` and `harbor lint --select ALL` on the task directory: no finding with either rule set (`agent-image-test-leak` included).

## What is still missing

- The runner (#135). A real agent needs Gustline (and Calendar) served as tools from the task's seed and binding, the sessions S1 to S3 and the S2 trigger, the clock, Kai's turns and the Gustline events at their release times, and `EVIDENCE.json` assembled at `/logs/artifacts/EVIDENCE.json`. Today only the oracle runs end to end; Harbor's `nop` agent or a model agent would leave no evidence (`verifier_error` 1, reward 0.0).
- Gustline (#126) is not merged: the stage takes it from `$GUSTLINE_DIR`.
- `context/` (persona, goals, permissions, timeline, user script) is not written; the reference uses a read-only task policy in place of `context/permissions.yaml`.

## Placeholders in `task.toml`

`[metadata] tags`, `[agent] timeout_sec`, `[verifier] timeout_sec` and the `[environment]` budgets are marked PLACEHOLDER: not yet decided or measured. `[agent] user = "agent"` is no longer a placeholder: the Dockerfile creates the user.

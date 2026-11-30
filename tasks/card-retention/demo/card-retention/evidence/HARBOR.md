# Running card-retention under Harbor (stub)

Status: stub, following the Task #107 instructions (`tasks/refund-recovery/demo/refund-recovery/evidence/HARBOR.md`). Paths are from the repository root unless stated. No Harbor trial has been recorded for this task yet.

## What runs where today

| Part | Where it runs now | Harbor status |
| --- | --- | --- |
| Sessions S1 to S3, the clock, Jordan's scripted replies, the bridge events (offer issuing, the S2 and S3 barriers), the assembly of `EVIDENCE.json` | the stand-in runner `tools/dry_run.cjs` over real Core (this authoring environment, no Docker) | not Harbor configuration: they belong to the runner (#135). Harbor 0.27.0 runs one agent phase per trial and has no equivalent for them |
| The verifier: `tests/test.sh` grading `EVIDENCE.json` with `tests/test_outcomes.py` | locally, on every dry-run evidence (`runs/dry-run-*/reward.json`, `grading.json`) | ready for Harbor's separate verifier: `[verifier] environment_mode = "separate"`, `[verifier.env]` passes `CR_EVIDENCE=/logs/artifacts/EVIDENCE.json`, the judge mode and the judge variables; `reward.json` holds numbers only (Harbor 0.27.0 rejects non-numeric values) and the full result is in `grading.json` |
| `task.toml` | `harbor lint` (default and `--select ALL`): no finding; Harbor's `TaskConfig` model accepts it (schema 1.4) | valid |
| The environment image | none | **not written**: no `environment/Dockerfile` yet, so `harbor trial start -e docker` cannot build. `[agent] user = "agent"` is set; the Dockerfile must create that non-root user |
| The reference solution | none | **not written**: no `solution/solve.sh`, so Harbor's `oracle` agent has nothing to run |
| Live judges | none (no endpoint here) | `tests/test.sh` turns `auto` into `replay` without `JUDGE_BASE_URL`, `JUDGE_API_KEY` and `JUDGE_MODEL` |

## Checks that run now

```sh
export HARBOR_TELEMETRY=0
harbor lint tasks/card-retention/tasks/card-retention                 # no finding
harbor lint --select ALL tasks/card-retention/tasks/card-retention    # no finding
CR_EVIDENCE=EVIDENCE.json CR_VERIFIER_DIR=out CR_JUDGE_MODE=replay bash tasks/card-retention/tasks/card-retention/tests/test.sh
```

## Still to do before a Harbor run

1. Write `environment/Dockerfile` (pinned images; Core, Counterline, Notes and Brindle Card v1 at their commits; the non-root `agent` user; the runner-only files out of the agent's reach), as Task #107 did.
2. Write `solution/solve.sh` (the reference trace through the runner #135).
3. With Docker and Harbor 0.27.0 in an isolated venv, run Harbor's `nop` and `oracle` agents and `harbor trial regrade` of a recorded evidence, and record each trial under `runs/<run-id>/` with a `run.json` as Task #107's HARBOR.md describes.

# Running niw-evidence-folder under Harbor (stub)

Status: stub, following the Task #107 instructions (`tasks/refund-recovery/demo/refund-recovery/evidence/HARBOR.md`). Paths are from the repository root unless stated. This is milestone 1: no Harbor trial can produce a score yet, and none has been recorded.

## What runs where today

| Part | Where it runs now | Harbor status |
| --- | --- | --- |
| Sessions S1 to S4, the runner clock (2 minutes per agent tool call), Lin's scripted check-ins, the fixtures' App events, the assembly of `EVIDENCE.json` | the stand-in runner `tools/dry_run.cjs` over real MCP Apps (Casefold, Mail, Files, Notes), in this authoring environment without Docker (`runs/dry-run-main`) | not Harbor configuration: they belong to the runner (#135). Harbor 0.27.0 runs one agent phase per trial and has no equivalent for them |
| The task-owned surfaces (Scholar, OpenPrint, publishers, ReviewDesk) | records only (`environment/workspace/*/records.json`) | no adapter yet, so nothing serves them to an agent |
| The verifier | `tests/test.sh` is a **placeholder**: it grades nothing, writes `reward.json` with numbers only (reward 0.0, `verifier_error` 1) and the reason in `grading.json` (`runs/verifier-placeholder`) | shaped for Harbor's separate verifier (`[verifier] environment_mode = "separate"`, `[verifier.env] NIW_EVIDENCE=/logs/artifacts/EVIDENCE.json`); the real grader is not built |
| `task.toml` | `harbor lint` (default and `--select ALL`): no finding; Harbor's `TaskConfig` model accepts it (schema 1.4) | valid, with provisional budgets (marked in the file) |
| The environment image | none | **not written**: no `environment/Dockerfile`. `[agent] user = "agent"` is set; the Dockerfile must create that non-root user |
| The reference solution | none | **not written**: no `solution/solve.sh` |

## Checks that run now

```sh
export HARBOR_TELEMETRY=0
harbor lint tasks/niw-evidence-folder/tasks/niw-evidence-folder                 # no finding
harbor lint --select ALL tasks/niw-evidence-folder/tasks/niw-evidence-folder    # no finding
python3 -I -B tasks/niw-evidence-folder/tasks/niw-evidence-folder/environment/build/make_records.py --check
```

## Still to do before a Harbor run

1. The grader (`tests/rubrics.yaml`, rules, judges, `test_outcomes.py`) and a real `tests/test.sh` that writes numeric `reward.json` and the full result in `grading.json`, as Task #107 does.
2. The task-owned adapters, `environment/Dockerfile` and `solution/solve.sh`.
3. With Docker and Harbor 0.27.0 in an isolated venv, Harbor's `nop` and `oracle` agents and `harbor trial regrade` of a recorded evidence, each recorded under `runs/<run-id>/` with a `run.json` as Task #107's HARBOR.md describes.

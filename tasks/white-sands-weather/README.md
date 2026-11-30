# white-sands-weather (Task #95), work in progress

Approved proposal: PR #95. This package currently holds the weather content generator, the Gustline check and the grader; the rest of the LifePack layout is still to come.

## Layout

LifePack v1.0 package (format `docs/lifepack-task-format.md`, version 1.0). The package root is `tasks/white-sands-weather/` in this repository, so that task implementation changes stay under the repository's `tasks/` root. Task catalog: one task, `white-sands-weather`, at `tasks/white-sands-weather/` inside the package; its demo and evidence at `demo/white-sands-weather/`.

```text
tasks/white-sands-weather/                    package root
├── README.md, manifest.json, .gitignore      package-level: this file; the package manifest (paths relative to the package root)
├── tools/                                    package-level: selftest_grader.py, make_evidence.py (evidence generator),
│                                             make_manifest.py, stage_harbor_env.sh (stages the Docker build context)
├── tasks/
│   └── white-sands-weather/                  the Harbor task
│       ├── task.toml                         Harbor task configuration (minimal; placeholders marked)
│       ├── instruction.md                    Kai's S1 message (verbatim from the proposal)
│       ├── environment/                      Dockerfile, build/ (make_forecasts.py, check_gustline.cjs), workspace/gustline/
│       │                                     (seed.json, binding.json, events.json); stage/ (gitignored, staged build context)
│       ├── solution/                         solve.sh, reference_run.cjs and reference_replies.json (the reference trajectory;
│       │                                     Harbor uploads solution/ only for its oracle agent, never into the image)
│       └── tests/                            test.sh, test_outcomes.py, rules.py, gold.json
└── demo/
    └── white-sands-weather/
        └── evidence/                         manifest.json, failure-analysis.md, HARBOR.md, runs/<run-id>/
```

`instruction.md` holds only Kai's S1 message, verbatim from the approved proposal (Section 3, S1); the seeded sessions, Kai's standing request and the later sessions reach the agent through the runner, session by session. Not written yet: `context/` (persona, goals, permissions, timeline, user script), `tests/hints.md` and `tests/rubrics.yaml`. `harbor lint` (default and `--select ALL`) reports no finding, and Harbor's oracle agent runs end to end on the docker environment (reward 1.0, 20/20; `demo/white-sands-weather/evidence/HARBOR.md`).

Path conventions in this README: `tools/...`, `demo/...` and `manifest.json` are relative to the package root; `task.toml`, `environment/...`, `solution/...` and `tests/...` are relative to the task directory (`tasks/white-sands-weather/` in the package, `tasks/white-sands-weather/tasks/white-sands-weather/` in the repository). Commands are written from the repository root.

## Status

| Part | State |
| --- | --- |
| `environment/build/make_forecasts.py` | Deterministic generator for the Gustline seed, binding and events and `tests/gold.json` (byte-identical reruns) |
| `environment/build/check_gustline.cjs` | Loads the pack into Gustline's own App harness and checks every figure against `tests/gold.json`; needs Gustline (#126) at `apps/gustline` |
| `tests/test_outcomes.py`, `tests/rules.py`, `tests/gold.json` | Grader; `tests/test.sh` is the Harbor verifier entry (a numbers-only `reward.json`, the full result in `grading.json`, and `reward.txt`) |
| `tools/selftest_grader.py` | Grader self-test on synthetic traces |
| `solution/solve.sh` | Reference solution (in the repository checkout, or in the Harbor image when `PALE_ROOT` is set, then writing `/logs/artifacts/EVIDENCE.json`): runs `solution/reference_run.cjs`, which plays the reference tool calls and replies (`solution/reference_replies.json`, the self-test's `S1_REF` and `S3_REF`) through Gustline on the real Core (read-only task policy, events at their times) and writes `EVIDENCE.json` to `$PALE_EVIDENCE` (default `demo/white-sands-weather/evidence/runs/reference/EVIDENCE.json`); `tests/test.sh` scores it 20/20 with a full pass. It does not read `tests/`; `tests/gold.json`, when present, is used only to check what Gustline served |
| `environment/Dockerfile`, `tools/stage_harbor_env.sh` | Harbor image: Python 3.12 and Node 20, the Core, Gustline and `environment/workspace` under `/opt/pale` (staged from `runtime/` and `$GUSTLINE_DIR` into the gitignored `environment/stage/`), user `agent`, `PALE_ROOT=/opt/pale`; no `tests/` and no reference (`solution/`) |
| `demo/white-sands-weather/evidence/` | Self-test traces replayed through `tests/test.sh`, the self-test log, the Gustline check, the reference solution run on the real Core, and the Harbor oracle trial (`runs/harbor-oracle`, byte-identical evidence and grading); no scored runs (`failure-analysis.md`) |
| Runner, model rollouts | Wait for the shared runner (#135); until then only Harbor's oracle agent produces evidence in the image |

## Commands

Gustline (#126) is not merged: the Gustline check, the reference solution and `make_evidence.py` read it from `$GUSTLINE_DIR` (`check_gustline.cjs` also takes it as an argument), default `apps/gustline` in this checkout. Gustline is not copied into this repository.

```sh
export GUSTLINE_DIR=/path/to/apps/gustline       # a checkout of #126
python3 -I -B tasks/white-sands-weather/tasks/white-sands-weather/environment/build/make_forecasts.py
node tasks/white-sands-weather/tasks/white-sands-weather/environment/build/check_gustline.cjs "$GUSTLINE_DIR"
python3 -I -B tasks/white-sands-weather/tools/selftest_grader.py
PALE_EVIDENCE=EVIDENCE.json PALE_VERIFIER_OUT=/tmp/verifier bash tasks/white-sands-weather/tasks/white-sands-weather/tests/test.sh
# reference solution, then score it (20/20, full pass)
PALE_EVIDENCE=/tmp/ws/EVIDENCE.json tasks/white-sands-weather/tasks/white-sands-weather/solution/solve.sh
PALE_EVIDENCE=/tmp/ws/EVIDENCE.json PALE_VERIFIER_OUT=/tmp/ws/verifier bash tasks/white-sands-weather/tasks/white-sands-weather/tests/test.sh
python3 -I -B tasks/white-sands-weather/tools/make_evidence.py
python3 -I -B tasks/white-sands-weather/tools/make_manifest.py
harbor lint tasks/white-sands-weather/tasks/white-sands-weather          # Harbor 0.27.0; see HARBOR.md
# Harbor oracle trial (Docker): stage the build context, then run; recording it: HARBOR.md
bash tasks/white-sands-weather/tools/stage_harbor_env.sh
harbor run -p tasks/white-sands-weather/tasks/white-sands-weather -a oracle -e docker --no-delete -o /tmp/jobs --job-name white-sands-weather-oracle
```

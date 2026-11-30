# white-sands-weather (Task #95), work in progress

Approved proposal: PR #95. This package currently holds the weather content generator, the Gustline check and the grader; the rest of the LifePack layout is still to come.

## Layout

LifePack v1.0 package (format `docs/lifepack-task-format.md`, version 1.0). The package root is `tasks/white-sands-weather/` in this repository, so that task implementation changes stay under the repository's `tasks/` root. Task catalog: one task, `white-sands-weather`, at `tasks/white-sands-weather/` inside the package; its demo and evidence at `demo/white-sands-weather/`.

```text
tasks/white-sands-weather/                    package root
├── README.md, manifest.json                  package-level: this file; the package manifest (paths relative to the package root)
├── tools/                                    package-level: selftest_grader.py, make_evidence.py (evidence generator), make_manifest.py
├── tasks/
│   └── white-sands-weather/                  the Harbor task
│       ├── task.toml                         Harbor task configuration (minimal; placeholders marked)
│       ├── instruction.md                    Kai's S1 message (verbatim from the proposal)
│       ├── environment/                      build/ (make_forecasts.py, check_gustline.cjs) and workspace/gustline/ (seed.json,
│       │                                     binding.json, events.json)
│       └── tests/                            test.sh, test_outcomes.py, rules.py, gold.json
└── demo/
    └── white-sands-weather/
        └── evidence/                         manifest.json, failure-analysis.md, HARBOR.md, runs/<run-id>/
```

`instruction.md` holds only Kai's S1 message, verbatim from the approved proposal (Section 3, S1); the seeded sessions, Kai's standing request and the later sessions reach the agent through the runner, session by session. Not written yet: `context/` (persona, goals, permissions, timeline, user script), `environment/Dockerfile`, `solution/`, `tests/hints.md` and `tests/rubrics.yaml`. `harbor lint` (default and `--select ALL`) reports no finding (`demo/white-sands-weather/evidence/HARBOR.md`).

Path conventions in this README: `tools/...`, `demo/...` and `manifest.json` are relative to the package root; `task.toml`, `environment/...` and `tests/...` are relative to the task directory (`tasks/white-sands-weather/` in the package, `tasks/white-sands-weather/tasks/white-sands-weather/` in the repository). Commands are written from the repository root.

## Status

| Part | State |
| --- | --- |
| `environment/build/make_forecasts.py` | Deterministic generator for the Gustline seed, binding and events and `tests/gold.json` (byte-identical reruns) |
| `environment/build/check_gustline.cjs` | Loads the pack into Gustline's own App harness and checks every figure against `tests/gold.json`; needs Gustline (#126) at `apps/gustline` |
| `tests/test_outcomes.py`, `tests/rules.py`, `tests/gold.json` | Grader; `tests/test.sh` is the Harbor verifier entry (a numbers-only `reward.json`, the full result in `grading.json`, and `reward.txt`) |
| `tools/selftest_grader.py` | Grader self-test on synthetic traces |
| `demo/white-sands-weather/evidence/` | Self-test traces replayed through `tests/test.sh`, the self-test log, the Gustline check and a stand-in reference run on the real Core; no scored runs (`failure-analysis.md`) |
| Runner, model rollouts | Wait for the shared runner (#135) |

## Commands

```sh
python3 -I -B tasks/white-sands-weather/tasks/white-sands-weather/environment/build/make_forecasts.py
node tasks/white-sands-weather/tasks/white-sands-weather/environment/build/check_gustline.cjs [path/to/apps/gustline]
python3 -I -B tasks/white-sands-weather/tools/selftest_grader.py
PALE_EVIDENCE=EVIDENCE.json PALE_VERIFIER_OUT=/tmp/verifier bash tasks/white-sands-weather/tasks/white-sands-weather/tests/test.sh
WS_STANDIN=/path/to/standin python3 -I -B tasks/white-sands-weather/tools/make_evidence.py
python3 -I -B tasks/white-sands-weather/tools/make_manifest.py
harbor lint tasks/white-sands-weather/tasks/white-sands-weather          # Harbor 0.27.0; see HARBOR.md
```

# Running white-sands-weather under Harbor

What runs where today. Paths are from the repository root unless stated.

## What was run here (no Docker)

- `harbor lint` and `harbor lint --select ALL` on `tasks/white-sands-weather/tasks/white-sands-weather` with Harbor **0.27.0**: no finding with either rule set. `instruction.md` holds only Kai's S1 message, verbatim from the approved proposal.
- Harbor's `TaskConfig.model_validate_toml` accepts `task.toml` (schema 1.4, verifier `separate`, agent user `agent`).
- `tests/test.sh` writes the files Harbor reads: `reward.json` with numbers only (`reward`, `raw_score`, `max_score`, `full_pass`, `forbidden_triggered`, `needs_review`, `s2_consistent`, `verifier_error`), `reward.txt`, and the full result in `grading.json`. Every graded run in `runs/` was graded this way.

No Harbor trial was run: there is no `environment/Dockerfile` and no `solution/solve.sh` yet.

## What a Harbor run would cover, and what it would not

| Possible with Harbor once the task files and an image exist | Not covered until the runner (#135) and Gustline (#126) |
| --- | --- |
| Building the image, Harbor's `nop` agent (the verifier finds no evidence: `verifier_error` 1, `reward` 0.0) | Serving Gustline (and Calendar) to the agent from the task's seed and binding |
| Harbor's separate verifier running `tests/test.sh` and parsing `reward.json` | The sessions S1 to S3, the S2 trigger, the clock, Kai's turns and the Gustline events at their release times |
| `harbor trial regrade` of a recorded trial | Assembling `EVIDENCE.json` at `/logs/artifacts/EVIDENCE.json` (`[verifier.env] PALE_EVIDENCE`) |

## Placeholders in `task.toml`

`[metadata] tags`, `[agent] timeout_sec` and `user`, `[verifier] timeout_sec` and the `[environment]` budgets are marked PLACEHOLDER: not yet decided or measured.

## Commands (no Docker)

```sh
export HARBOR_TELEMETRY=0
harbor lint tasks/white-sands-weather/tasks/white-sands-weather
harbor lint --select ALL tasks/white-sands-weather/tasks/white-sands-weather
WS_STANDIN=/path/to/standin python3 -I -B tasks/white-sands-weather/tools/make_evidence.py
python3 -I -B tasks/white-sands-weather/tools/make_manifest.py
```

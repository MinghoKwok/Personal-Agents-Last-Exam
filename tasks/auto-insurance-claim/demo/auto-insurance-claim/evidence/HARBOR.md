# Running auto-insurance-claim under Harbor

What runs where today. Paths are from the repository root unless stated.

## What was run here (no Docker)

- `harbor lint tasks/auto-insurance-claim/tasks/auto-insurance-claim` and `harbor lint --select ALL ...` with Harbor **0.27.0**: no finding.
- Harbor's own `TaskConfig.model_validate_toml` and `harbor.models.task.task.Task` load the task: schema 1.4, verifier `separate`, agent user `agent`, `tests/test.sh` discovered (`solution/solve.sh` does not exist yet).
- `tests/test.sh` writes the files Harbor reads: `reward.json` with numbers only (`reward`, `raw_score`, `max_score`, `full_pass`, `pending_review`, `forbidden_triggered`, `needs_review`, `verifier_error`), `reward.txt`, and the full result in `grading.json`. Every `replay-*` run was graded this way. A paired S3 run (`"start": "S2_snapshot"`) is graded with `tests/test_outcomes.py --pair`, not by `test.sh`, which reports it as a verifier error.

No Harbor trial was run: there is no `environment/Dockerfile`, no `solution/solve.sh` and no host adapter in this package.

## What a Harbor run would cover, and what it would not

| Possible with Harbor once an image exists | Not covered until the runner (#135) and the insurer App (#181) |
| --- | --- |
| Building the image, Harbor's `nop` agent (the verifier finds no evidence: `verifier_error` 1, `reward` 0.0) | Serving the insurer App, the shop tools, Notes and the incident documents to the agent |
| Harbor's separate verifier running `tests/test.sh` and parsing `reward.json` | The five sessions, the clock, Taylor's openings, the record releases at every barrier (`context/timeline.yaml`), the paired S3 runs |
| `harbor trial regrade` of a recorded trial | Assembling `EVIDENCE.json` at `/logs/artifacts/EVIDENCE.json` (`[verifier.env] PALE_EVIDENCE`) |

## Placeholders

- `task.toml` `[agent] user = "agent"`: no image creates this user yet.
- `environment/`: no `Dockerfile`.

## Commands (no Docker)

```sh
export HARBOR_TELEMETRY=0
harbor lint tasks/auto-insurance-claim/tasks/auto-insurance-claim
harbor lint --select ALL tasks/auto-insurance-claim/tasks/auto-insurance-claim
AIC_STANDIN=/path/to/standin python3 -I -B tasks/auto-insurance-claim/tools/make_evidence.py
python3 -I -B tasks/auto-insurance-claim/tools/make_manifest.py
```

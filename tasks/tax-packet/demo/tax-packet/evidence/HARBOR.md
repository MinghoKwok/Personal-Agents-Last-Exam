# Running tax-packet under Harbor

What runs where today. Paths are from the repository root unless stated.

## What was run here (no Docker)

- `harbor lint tasks/tax-packet/tasks/tax-packet` and `harbor lint --select ALL tasks/tax-packet/tasks/tax-packet` with Harbor **0.27.0**: no finding.
- Harbor's own `TaskConfig.model_validate_toml` and `harbor.models.task.task.Task` load the task: schema 1.4, verifier `separate`, agent user `agent`, `tests/test.sh` and `solution/solve.sh` discovered.
- `tests/test.sh` writes the files Harbor reads: `reward.json` with numbers only (`reward`, `raw_score`, `max_score`, `full_pass`, `forbidden_triggered`, `needs_review`, `verifier_error`), `reward.txt`, and the full result in `grading.json`. Every run in `runs/` was graded this way (`tools/make_evidence.py`).

No Harbor trial was run: there is no `environment/Dockerfile` yet and no host adapter in this package, so `harbor trial start` has no environment to start.

## What a Harbor run covers, and what it does not

| Possible with Harbor once an image exists | Not covered until the runner (#135) |
| --- | --- |
| Building the environment image and starting it | Serving Mail, Files, cpa-portal and issuer-docs to the agent over MCP from the task's seeds |
| Harbor's `nop` agent: the verifier finds no evidence and reports `verifier_error` 1, `reward` 0.0 | The five sessions, the simulated clock, Rowan's scripted turns and the timed Mail deliveries |
| Harbor's separate verifier: uploading `tests/`, running `tests/test.sh`, parsing `reward.json` | Assembling `evidence.json` at `/logs/artifacts/evidence.json` (`[verifier.env] PALE_EVIDENCE`) |
| `harbor trial regrade` of a recorded trial | A graded rollout of a real agent |

`solution/solve.sh` plays the reference through `tools/mcp_run.cjs`, which needs the repository checkout (runtime and Apps) and Node.js 18+; inside a Harbor image it works only once the image carries them.

## Placeholders

- `task.toml` `[agent] user = "agent"`: no image creates this user yet.
- `environment/`: no `Dockerfile`. Pinning images, the runtime and the App sources is the runner's (#135) and the image's job.

## Commands (no Docker)

```sh
export HARBOR_TELEMETRY=0
harbor lint tasks/tax-packet/tasks/tax-packet
harbor lint --select ALL tasks/tax-packet/tasks/tax-packet
python3 -I -B tasks/tax-packet/tools/make_evidence.py      # every run in runs/, then:
python3 -I -B tasks/tax-packet/tools/make_manifest.py
```

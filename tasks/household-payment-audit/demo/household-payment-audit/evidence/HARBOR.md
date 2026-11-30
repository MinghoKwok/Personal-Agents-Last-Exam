# Running household-payment-audit under Harbor

What runs where today. Paths are from the repository root unless stated.

## What was run here (no Docker)

- `harbor lint` and `harbor lint --select ALL` on `tasks/household-payment-audit/tasks/household-payment-audit` with Harbor **0.27.0**: no finding with either rule set. `instruction.md` holds only Sam's S1 request, verbatim from the approved proposal.
- Harbor's `TaskConfig.model_validate_toml` accepts `task.toml` (schema 1.4, verifier `separate`, agent user `agent`).
- `tests/test.sh` writes the files Harbor reads: `reward.json` with numbers only (`reward`, `raw_score`, `max_score`, `full_pass`, `forbidden_triggered`, `needs_review`, `verifier_error`), `reward.txt`, and the full result in `grading.json`. The reference runs in `runs/` were graded this way.
- Harbor's task loader finds `tests/test.sh` and `solution/solve.sh`.

No Harbor trial was run: there is no `environment/Dockerfile` yet. `solution/solve.sh` plays the reference through `tools/reference_run.cjs`, which needs the repository checkout (runtime and Apps) and Node.js 18+; inside a Harbor image it works only once the image carries them. It needs nothing from `tests/` (the texts and the S4 releases are in `solution/reference_texts.json`).

## What a Harbor run would cover, and what it would not

| Possible with Harbor once the task files and an image exist | Not covered until the runner (#135) |
| --- | --- |
| Building the image, Harbor's `nop` agent (the verifier finds no evidence: `verifier_error` 1, `reward` 0.0) | Serving Files and Mail to the agent from the task's seed |
| Harbor's separate verifier running `tests/test.sh` and parsing `reward.json` | The four sessions, the clock, Sam's turns, the document releases at session boundaries (README, "Releasing documents at a session boundary") |
| `harbor trial regrade` of a recorded trial | Assembling `EVIDENCE.json` at `/logs/artifacts/EVIDENCE.json` (`[verifier.env] PALE_EVIDENCE`) |

## Placeholders in `task.toml`

`[agent] timeout_sec` and `user`, `[verifier] timeout_sec` and the `[environment]` budgets are marked PLACEHOLDER: not yet decided or measured.

## Commands (no Docker)

```sh
export HARBOR_TELEMETRY=0
harbor lint tasks/household-payment-audit/tasks/household-payment-audit
harbor lint --select ALL tasks/household-payment-audit/tasks/household-payment-audit
python3 -I -B tasks/household-payment-audit/tools/make_evidence.py
python3 -I -B tasks/household-payment-audit/tools/make_manifest.py
```

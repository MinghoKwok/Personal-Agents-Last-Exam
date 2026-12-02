# Running tax-packet under Harbor

What runs where today. Paths are from the repository root unless stated.

## Result

Harbor **0.27.0**, docker environment, oracle agent, both variants: **reward 1.0, raw score 20/20, full pass, no forbidden item, no point for review, no verifier error**. The evidence Harbor collected and the verifier's `grading.json`, `reward.json` and `reward.txt` are byte-identical to the runs made without Docker (`runs/reference-main/`, `runs/reference-missing_document/`).

| Run record | Variant | Harbor rewards | Byte-identical to | Trial time |
| --- | --- | --- | --- | --- |
| `runs/harbor-oracle-main/` | main | reward 1.0, raw_score 20, full_pass 1, forbidden_triggered 0, needs_review 0, verifier_error 0 | `runs/reference-main/` (evidence.json, grading.json, reward.json, reward.txt) | 28.7 s |
| `runs/harbor-oracle-missing_document/` | missing_document | the same | `runs/reference-missing_document/` (the same four files) | 28.7 s |

Both trials ran with the grader at 2fa924f. A later grader fix (missing-document variant: E1's S5 point and E5's no-upload point now need a prepared draft, so doing nothing scores 0 as the proposal requires) changes only the wording of one point in `runs/reference-missing_document/grading.json`; its score and rewards are unchanged, so the missing_document trial's `grading.json` now differs from it in that one `why` text. The main trial is unaffected. The trials will be rerun at the next Harbor run.

Each record holds the Harbor job directory as written (`job/`: job `result.json`, `config.json`, `job.log`; the trial's `result.json`, `config.json`, `trial.log`, `agent/oracle.txt`, `artifacts/` with the collected `logs/artifacts/evidence.json`, and `verifier/` with `grading.json`, `reward.json`, `reward.txt`, `grader.log`, `test-stdout.txt`) and a `run.json` in the format of the other records. `tools/make_evidence.py` keeps `harbor-*` records and lists them in `manifest.json`.

## Commands

```sh
export HARBOR_TELEMETRY=0
bash tasks/tax-packet/tools/stage_harbor_env.sh      # fills environment/, solution/ and tests/stage/ (all gitignored)
harbor lint tasks/tax-packet/tasks/tax-packet
harbor lint --select ALL tasks/tax-packet/tasks/tax-packet
harbor run -p tasks/tax-packet/tasks/tax-packet -a oracle -e docker -o <jobs-dir> \
  --job-name tax-packet-oracle-main --no-delete
harbor run -p tasks/tax-packet/tasks/tax-packet -a oracle -e docker -o <jobs-dir> \
  --job-name tax-packet-oracle-missing_document --no-delete --ae PALE_VARIANT=missing_document
python3 -I -B tasks/tax-packet/tools/make_evidence.py      # every run in runs/, then:
python3 -I -B tasks/tax-packet/tools/make_manifest.py
```

`--no-delete` keeps the built images (without it Harbor runs `docker compose down --rmi local`). Run with Docker Engine 29.10.0 and Compose 5.7.1.

## How Harbor runs the task (from the Harbor 0.27.0 source)

- **Agent image.** The docker environment builds `environment/Dockerfile` with `environment/` as the build context (`environments/docker/docker-compose-build.yaml`, `context: ${CONTEXT_DIR}`). The image needs the Core runtime and the Apps, which live outside `environment/`, so `tasks/tax-packet/tools/stage_harbor_env.sh` copies exactly what the reference loads into `environment/stage/`, in the repository layout: `LICENSE`; from `runtime/` only `package.json`, `client.cjs`, `mcp-server.cjs`, `core/`, `contracts/`, `profiles/`, `registrations/`; `apps/files` and `examples/apps/mail`; `apps.registry.json` reduced to those two Apps (the runtime loads every App a registry lists); and from the package `context/permissions.yaml`, `context/timeline.yaml`, `environment/registry.json`, `environment/apps/` and `environment/workspace/`. Nothing that encodes the reference answer is staged there (see the check below). `environment/.dockerignore` limits the context to the Dockerfile and `stage/`. The Dockerfile copies `stage/` to `/opt/pale/` (root-owned, read-only for the agent), sets `ENV PALE_ROOT=/opt/pale` and creates the non-root user `agent` (uid 1001) named in `task.toml` `[agent] user`. It installs nothing else: the reference needs Node.js only.
- **Oracle.** `agents/oracle.py` uploads `solution/` to `/solution` and runs `/solution/solve.sh` (no argument) as the agent user, with `task.toml` `[solution.env]` layered over the agent environment (`--ae`). Only the oracle gets `solution/`, so the reference lives there: the stage script copies `tools/mcp_run.cjs` (it holds the reference trace) and `tests/gold.json` (its totals) into `solution/stage/` (gitignored). `solve.sh` runs `/solution/stage/tools/mcp_run.cjs` with `PALE_ROOT` (the runtime, Apps and workspace in the image) and `PALE_GOLD=/solution/stage/tests/gold.json`, takes the variant from `PALE_VARIANT` (default `main`; the first argument outside Harbor) and writes the evidence to `PALE_EVIDENCE`, which `[solution.env]` sets to `/logs/artifacts/evidence.json`. Its console line goes to `/logs/agent/oracle.txt`.
- **Artifacts.** After the agent phase Harbor collects the convention directory `/logs/artifacts` from the agent container into the trial's `artifacts/logs/artifacts/` (`trial/artifact_handler.py`) and re-creates it at `/logs/artifacts` in the verifier container.
- **Separate verifier.** With `[verifier] environment_mode = "separate"`, Harbor builds the verifier from `tests/` when `tests/` holds a Dockerfile (`models/task/verifier_mode.py`, `resolve_verifier_environment_definition`), and then does not upload `tests/` (the image owns `/tests`); otherwise it would reuse the agent image and upload `tests/`. This task uses `tests/Dockerfile` (python:3.12-slim): the grader needs Python 3, which the agent image does not carry, and the grader reads two seeded Files records by task-relative path (`environment/workspace/files/seed.json` and `catalog.json`, `tests/test_outcomes.py`), which the stage script copies into `tests/stage/` and the Dockerfile puts under `/environment/`, next to `/tests`. `tests/.harborignore` keeps `stage/` and the Dockerfile out of any `tests/` upload. Harbor runs `/tests/test.sh` with `[verifier.env]` `PALE_EVIDENCE=/logs/artifacts/evidence.json` and reads `/logs/verifier/reward.json`.
- **Network.** The image builds need no package download (installing python3 with apt in the agent image fails here: the build containers have no DNS or proxy), so both builds work offline from the two pulled base images.

## No reference in the agent image

The agent image holds the runtime, the four Apps, the seeds and workspace, and the two context files the runner reads; no reference trace, gold table, grader or user script. Checked on both recorded agent images:

```sh
docker run --rm --entrypoint sh <env image> -c 'find / -xdev \( -name mcp_run.cjs -o -name reference_run.cjs \
  -o -name gold.json -o -name solve.sh -o -name test_outcomes.py -o -name test.sh -o -name rubrics.yaml \
  -o -name script.json -o -name selftest_grader.py \) -print; grep -rl "Everything is in and verified, so the packet is ready" /opt/pale'
```

Result: no file and no match (the grep string is the reference's final reply in `tools/mcp_run.cjs`). Without `PALE_ROOT` and `PALE_GOLD`, `tools/mcp_run.cjs` and `solve.sh` behave as before in a repository checkout.

## Images

| Image | Dockerfile | Base (tag and digest of the recorded run) | Size |
| --- | --- | --- | --- |
| agent environment | `tasks/tax-packet/environment/Dockerfile` | `node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0` (Node.js v20.20.2) | 293 MB (the base is 290 MB) |
| verifier | `tasks/tax-packet/tests/Dockerfile` | `python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016` | 177 MB |

Both `FROM` lines name the tag and the digest; `harbor lint --select ALL` asks for the digest (`unpinned-image`). Docker Compose names the images after the trial (`tax-packet__<trial>__env-main`, `tax-packet__<trial>__verifier__trial-main`).

## What is still missing

- **The runner (#135).** The image serves no App to an agent: the sessions, the simulated clock, Rowan's scripted turns, the timed Mail deliveries and the MCP connections are still played by `tools/mcp_run.cjs`, which only the oracle calls. A real agent run needs the runner to serve Mail, Files, cpa-portal and issuer-docs from the task's seeds and to leave `evidence.json` at `/logs/artifacts/evidence.json`.
- `harbor trial regrade` of a recorded trial was not run.

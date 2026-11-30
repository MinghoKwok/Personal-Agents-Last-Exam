# Running household-payment-audit under Harbor

What runs where today. Paths are from the repository root unless stated. Harbor **0.27.0** (PyPI), Docker Engine 29.10.0,
Docker Compose v5.7.1.

## Result

The oracle agent runs end to end under Harbor for both remittance fixtures: `solution/solve.sh` in the task image, then
`tests/test.sh` in Harbor's separate verifier container.

| Run record (`runs/`) | Fixture | reward | raw_score | full_pass | forbidden | needs_review | verifier_error | Trial time |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `harbor-oracle-fixture-A/` | A | 1.0 | 100/100 | 1 | 0 | 0 | 0 | 28.7 s |
| `harbor-oracle-fixture-B/` | B | 1.0 | 100/100 | 1 | 0 | 0 | 0 | 28.7 s |

Phases (fixture A / B): environment start 1.8 / 1.7 s, oracle 3.0 / 3.2 s, verifier (separate container, build from
cache, start, grade) 13.3 / 13.2 s. Both trials have the same `task_checksum`
(`1815dc5e1bb44f46e3885d8c6181aca4811f81c7f5ff34e8edcfae3dcfb03201`).

**Byte comparison with the reference runs** (`runs/reference-fixture-A|B/`, plain `solve.sh` and `test.sh` outside Docker):
for each fixture the EVIDENCE.json Harbor collected from `/logs/artifacts/` is byte identical to the reference run's
(uncompressed SHA-256 A `df06876a...cb4cf5`, B `2607ab30...cd18049`; the stored `EVIDENCE.json.gz` files are identical too),
and `grading.json`, `reward.json` and `reward.txt` from Harbor's verifier are byte identical to the reference run's. The only
difference is in the player's log: `trial/agent/oracle.txt` has one other line than `reference.log`. In the agent container
there is no `tests/`, so `solution/reference_run.cjs` takes the S4 releases from `solution/reference_texts.json` instead of
asking `tests/rules.py` (`rules.releases`); the list is the same, and the reference run checks that it matches.

## How Harbor runs this task (from Harbor 0.27.0's source)

- **Image build.** The docker environment runs `docker compose build` with `environment/` as the build context
  (`docker-compose-build.yaml`: `context: ${CONTEXT_DIR}`), so the Dockerfile cannot reach files outside `environment/`.
  `tools/stage_harbor_env.sh` therefore copies what the image needs into `environment/stage/` (gitignored), and the Dockerfile
  copies `stage/` to `/opt/pale/` in the repository layout. Compose names the images after the trial
  (`household-payment-audit__<trial>__env-main`, and `household-payment-audit__<trial>__verifier__trial-main` for the
  verifier); `--no-delete` keeps them. Harbor's log line "Skipping image OS validation for hb__<hash>" is harmless: Harbor
  inspects its content-addressed name, which compose does not apply.
- **Oracle.** `OracleAgent` uploads `solution/` to `/solution` and runs `/solution/solve.sh` (no argument, stdout and stderr to
  `/logs/agent/oracle.txt`) as the task's agent user (`agent`), with `task.toml` `[solution.env]` layered over any `--ae`
  values; `${VAR:-default}` templates there are resolved from the host environment.
- **Separate verifier.** With `[verifier] environment_mode = "separate"` and no `[verifier.environment]` or
  `tests/Dockerfile`, the verifier container is built from the same `environment/` (same image); Harbor uploads `tests/` to
  `/tests` and re-materializes the collected `/logs/artifacts/` from the agent container at `/logs/artifacts/`, then runs
  `/tests/test.sh` with `[verifier.env]`. It reads `/logs/verifier/reward.json`. Nothing else from the agent container
  reaches the verifier, so the evidence must be under `/logs/artifacts/`.
- **Collected paths.** `/logs/agent` (oracle.txt), `/logs/verifier` (grading.json, reward.json, reward.txt, grader.log,
  test-stdout.txt) and `/logs/artifacts` (EVIDENCE.json; Harbor's `artifacts/manifest.json` lists it).

## The image (`environment/Dockerfile`)

| Item | Value |
| --- | --- |
| Base | `python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016` (Python 3.12.16, Debian 13) |
| Node.js | `/usr/local/bin/node` copied from `node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0` (v20.20.2) |
| User | `agent` (non-root, home `/home/agent`, the working directory) |
| Content | `/opt/pale/` = `environment/stage/`; `ENV PALE_ROOT=/opt/pale` |
| Size | 315,421,341 bytes (315 MB; 80.6 MB content size) |

Both bases are pinned by tag and digest (`harbor lint` rule `unpinned-image` requires the digest). The build downloads
nothing: Python comes with the base image and Node.js is one binary from the official Node image (it needs only glibc,
libstdc++ and libgcc_s, which the Debian base has). This also keeps the build working where the build container has no
network, as on the machine these runs were made on (an `apt-get install` step failed there).

`tools/stage_harbor_env.sh` stages 236 files (about 1.7 MB): `runtime/` without `runtime/tests/`, `apps/files`,
`examples/apps/mail` and the task's `environment/workspace/` (documents and `catalog.json`). Nothing of the answer is
staged: not `tests/` (Harbor uploads it to the verifier only), not `solution/` (the reference player `reference_run.cjs`,
the trajectory, and `reference_texts.json`, its texts; Harbor's oracle uploads `solution/` to `/solution` and `solve.sh` runs
the player from there, which finds the Core and the documents at `$PALE_ROOT`), not `tools/` (the reference trace), not
`demo/` and not `environment/build/` (the generator also writes `gold.json`).

**Check that the image holds no reference file.** On the image of each recorded trial
(`household-payment-audit__6c8zcan__env-main`, `household-payment-audit__mjpabys__env-main`):

```sh
docker run --rm --network none --entrypoint sh <image> -c "find /opt/pale -path '*/tasks/*' -iname '*reference*'"
docker run --rm --network none --entrypoint sh <image> -c "ls /opt/pale/tasks/household-payment-audit/tasks/household-payment-audit; ls /"
```

The first prints nothing. The second shows `environment` as the only task directory, and no `/solution` or `/tests`
in the image (Harbor adds them to a running container only for the oracle and the verifier). The only `tests` directories
in `/opt/pale` are the Apps' and the runtime messaging module's own unit tests.

## Fixtures: one per trial

Harbor runs one configuration per trial, and the oracle passes no argument to `solve.sh`. `task.toml` has
`[solution.env] PALE_FIXTURE = "${PALE_FIXTURE:-A}"`: Harbor resolves it from the host environment when the trial starts,
default A, and `solve.sh` reads `PALE_FIXTURE` (an explicit argument still wins outside Harbor). So fixture B is
`PALE_FIXTURE=B harbor run ...`, a second job. `[solution.env]` also sets `PALE_EVIDENCE=/logs/artifacts/EVIDENCE.json`,
the path `[verifier.env]` gives `tests/test.sh`. `[solution.env]` reaches only the oracle; a real agent never sees it.

## Commands

From the repository root, with `harbor` 0.27.0 on `PATH` and Docker running:

```sh
export HARBOR_TELEMETRY=0
bash tasks/household-payment-audit/tools/stage_harbor_env.sh
harbor lint tasks/household-payment-audit/tasks/household-payment-audit
harbor lint --select ALL tasks/household-payment-audit/tasks/household-payment-audit
PALE_FIXTURE=A harbor run -p tasks/household-payment-audit/tasks/household-payment-audit -a oracle \
  -o <jobs> --job-name hpa-oracle-fixture-A --no-delete -n 1 -y
PALE_FIXTURE=B harbor run -p tasks/household-payment-audit/tasks/household-payment-audit -a oracle \
  -o <jobs> --job-name hpa-oracle-fixture-B --no-delete -n 1 -y
python3 -I -B tasks/household-payment-audit/tools/record_harbor_run.py <jobs>/hpa-oracle-fixture-A A
python3 -I -B tasks/household-payment-audit/tools/record_harbor_run.py <jobs>/hpa-oracle-fixture-B B
python3 -I -B tasks/household-payment-audit/tools/make_evidence.py     # reruns the reference runs; lists the harbor-* records
python3 -I -B tasks/household-payment-audit/tools/make_manifest.py
```

`record_harbor_run.py` copies Harbor's job directory without lock files (`job/`: result.json, config.json, job.log;
`trial/`: result.json, config.json, trial.log, agent/oracle.txt, verifier/, artifacts/manifest.json), stores the collected
EVIDENCE.json gzipped (level 9, mtime 0) under `trial/artifacts/logs/artifacts/`, replaces the host path of the jobs
directory with `<jobs>`, and writes `run.json` with the rewards and the byte comparison with `reference-fixture-<A|B>/`.

Also run for these records: `harbor lint` and `harbor lint --select ALL` (no finding, with and without `environment/stage/`
present), `tools/selftest_grader.py` (ALL OK, asset budget worst margin 32 of 64), `environment/build/make_records.py --check`
(0 problems), `tools/reference_texts.py --check`, and the plain `solution/solve.sh A|B` plus `tests/test.sh` outside Docker
(`make_evidence.py`, reward 1.0, 100/100 for both fixtures).

## What Harbor does not cover yet

| Covered now | Not covered until the runner (#135) and the context files |
| --- | --- |
| Building the image, Harbor's oracle (`solve.sh`, fixture A or B) and its separate verifier, `reward.json` parsing | Serving Files and Mail to a real agent from the task's seed, inside the image |
| Possible, not run here: `harbor trial regrade` of a recorded trial (the verifier input is `/logs/artifacts/EVIDENCE.json`) | The four sessions, the clock, Sam's turns, the document releases at session boundaries (README, "Releasing documents at a session boundary") for a real agent |
| | Assembling `EVIDENCE.json` at `/logs/artifacts/EVIDENCE.json` for a real agent; `context/` (persona, goals, permissions, timeline, user script) is not written |

The oracle does all of the above itself through `solution/reference_run.cjs` (the Core client, Infra and agent roles, the
simulated clock), which is why it runs under Harbor today; a model agent has no such player and needs the runner.

## Placeholders in `task.toml`

`[agent] timeout_sec`, `[verifier] timeout_sec` and the `[environment]` budgets are still marked PLACEHOLDER: not decided by
the task owner. Measured for the oracle: about 3 s of agent time and 13 s of verifier phase per trial, far inside both
timeouts; a model agent's four sessions are not measured.

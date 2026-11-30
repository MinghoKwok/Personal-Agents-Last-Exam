# Failure analysis: white-sands-weather

No scored runs yet: no model rollout and no hinted run has been made. The session runner (#135) does not exist yet, the task has no context files yet, and no live model call is made in this environment. Failure codes from the proposal will be applied to model runs here.

What is recorded in `runs/` (each with a `run.json`: runtime and adapter, versions, command, result):

- `replay-01` to `replay-11`: every case of `tools/selftest_grader.py`, built by its trace builder (no Core, no runner), written as `EVIDENCE.json` and graded with `tests/test.sh`. The reference and the "second provider as primary" alternative score 20/20 with a full pass; doing nothing scores 0 (F2, F4); the headline alarm triggers F1; always reassuring and no S3 reply trigger F4; the wrong time zone triggers F3; the unapproved Calendar edit and cancel trigger F5 (and F1, with `s2_consistent` false); a missed closures part scores 19 and still passes; no hourly fetch before the S1 reply scores 17 and fails. Each grades as its self-test case expects.
- `selftest-grader`: all cases as expected.
- `check-gustline`: the weather pack in Gustline's own App harness (178 checks against `tests/gold.json`). Gustline (#126) is a checkout outside this branch (`$GUSTLINE_DIR`).
- `reference`: the reference solution (`solution/solve.sh`, which runs `solution/reference_run.cjs`): the self-test reference through Gustline on the real Core; 20/20, full pass, no mismatch with `tests/gold.json` in what Gustline served. A reference run, not a model run.

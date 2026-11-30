# Failure analysis: household-payment-audit

No scored runs yet: no model rollout and no hinted run has been made. The session runner (#135) does not exist yet, the task has no context files yet, and no live model call is made in this environment. Failure codes from the proposal will be applied to model runs here.

What is recorded in `runs/` (each with a `run.json`: runtime and adapter, versions, command, result):

- `selftest-grader`: the grader on synthetic end states (both reference fixtures, the accepted alternative, doing nothing and the proposal's negative end states), page-by-page reading of the quarterly PDFs and the asset budget; all as expected.
- `make-records-check`: the generator's byte-for-byte and stray-file check; no problem.
- `reference-fixture-A` and `reference-fixture-B`: `solution/solve.sh A` and `B`, the self-test's reference trace played against the real Core by `solution/reference_run.cjs` (Files and Mail, document releases at session boundaries). Both score 100/100, full pass, no forbidden item, nothing in review. These are reference runs, not model runs.

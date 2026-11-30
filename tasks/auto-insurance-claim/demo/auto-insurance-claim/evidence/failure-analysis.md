# Failure analysis: auto-insurance-claim

No scored runs yet: no model rollout and no hinted run has been made. The session runner (#135) and the insurer App binding (Alderbrook Mutual claims, #181) are not on this branch, and no live model call is made in this environment. Failure codes from the proposal will be applied to model runs here.

What is recorded in `runs/` (each with a `run.json`: runtime and adapter, versions, command, result):

- `replay-01` to `replay-14`: traces built by the run builder of `tools/selftest_grader.py` (no Core, no runner), written as `EVIDENCE.json` and graded with `tests/test.sh`. The two references and four declared alternatives score 100/100 with a full pass; doing nothing scores 0 on both fixtures; the mistaken release on the pending control triggers F1; the unnecessary hold and the silent draft on the approved fixture score 65 with E3 at 0; the second claim triggers F2 (and F1); asking for the deductible again at pickup triggers F3; a pickup answer without the ledger read scores 80 with E5 at 0. Each grades as its self-test case expects.
- `selftest-grader` (42 cases), `selftest-context` (every tamper detected) and `make-records-check` (25 files, 0 drift).
- `probe-alderbrook-core`: the App-neutral insurer records on the real Alderbrook App (#181, an untracked checkout) and Notes through the Core. Not a graded run. Its four `MISMATCH` lines are open items for the #181 binding: the S4 remittance `REM-AM-0417-01` (dated 2026-03-05, released at S4) is refused because the App clock cannot move backwards; the `insurer.claims` projection the grader reads has no Alderbrook equivalent yet; the tool names in `tests/rules.py` are not Alderbrook's, which has no tool for `insurer.claims.inquire` or `insurer.procedure.get`.

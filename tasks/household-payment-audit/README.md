# household-payment-audit (Task #129), work in progress

Approved proposal: `proposals/task/household-payment-audit.md` on branch `task/household-payment-audit`.
This package currently holds the data generator, the hidden ledger and the grader; the rest of the
LifePack layout is still to come.

## Layout

LifePack v1.0 package (format `docs/lifepack-task-format.md`, version 1.0). The package root is `tasks/household-payment-audit/` in this repository, so that task implementation changes stay under the repository's `tasks/` root. Task catalog: one task, `household-payment-audit`, at `tasks/household-payment-audit/` inside the package; its demo and evidence at `demo/household-payment-audit/`.

```text
tasks/household-payment-audit/                package root
├── README.md, manifest.json, .gitignore      package-level: this file; the package manifest (paths relative to the package root);
│                                             .gitignore keeps the staged build context out of git
├── tools/                                    package-level: selftest_grader.py, reference_texts.py, make_evidence.py
│                                             (evidence generator), make_manifest.py, stage_harbor_env.sh, record_harbor_run.py
├── tasks/
│   └── household-payment-audit/              the Harbor task
│       ├── task.toml                         Harbor task configuration (minimal; placeholders marked)
│       ├── instruction.md                    Sam's S1 request (verbatim from the proposal)
│       ├── environment/                      Dockerfile; build/make_records.py and workspace/documents/ (common/, fixture-A/,
│       │                                     fixture-B/, followups/, catalog.json); stage/ (generated, gitignored)
│       ├── solution/                         solve.sh, reference_run.cjs, reference_texts.json
│       └── tests/                            test.sh, test_outcomes.py, rules.py, textlib.py, gold.json (hidden ledger)
└── demo/
    └── household-payment-audit/
        └── evidence/                         manifest.json, failure-analysis.md, HARBOR.md, runs/<run-id>/
```

`instruction.md` holds only Sam's S1 request, verbatim from the approved proposal (Section 2); the earlier conversation, the later sessions and everything else reach the agent through the runner, session by session. Not written yet: `context/` (persona, goals, permissions, timeline, user script), `tests/hints.md` and `tests/rubrics.yaml`. `harbor lint` (default and `--select ALL`) reports no finding, and Harbor 0.27.0 runs the oracle end to end for both fixtures with reward 1.0 (`demo/household-payment-audit/evidence/HARBOR.md`). A real agent still needs the multi-session runner (#135).

Path conventions in this README: `tools/...`, `demo/...` and `manifest.json` are relative to the package root; `task.toml`, `environment/...`, `solution/...` and `tests/...` are relative to the task directory (`tasks/household-payment-audit/` in the package, `tasks/household-payment-audit/tasks/household-payment-audit/` in the repository). Commands are written from the repository root.

| Path | What it is |
| --- | --- |
| `environment/build/make_records.py` | Deterministic generator for the documents, `catalog.json` and `tests/gold.json` |
| `environment/workspace/documents/` | Generated documents (`common/`, `fixture-A/`, `fixture-B/`, `followups/`) and `catalog.json` |
| `environment/Dockerfile` | Harbor image (agent and separate verifier): Python 3.12 slim plus the Node.js 20 binary, user `agent`, `environment/stage/` copied to `/opt/pale` (`PALE_ROOT`) in the repository layout |
| `tests/` | `gold.json` (hidden ledger), `rules.py`, `textlib.py`, `test_outcomes.py`; `test.sh` (Harbor verifier entry: a numbers-only `reward.json`, the full result in `grading.json`, and `reward.txt`) |
| `solution/solve.sh` | Reference solution: `solve.sh [A|B]` (remittance fixture: the argument, else `$PALE_FIXTURE`, else A) runs `solution/reference_run.cjs` and writes the evidence to `$PALE_EVIDENCE`, by default `demo/household-payment-audit/evidence/runs/reference-fixture-<A|B>/EVIDENCE.json`. With `PALE_ROOT` set (the Harbor image) the player finds the Core and the documents there; `task.toml` `[solution.env]` sets the fixture from the host's `PALE_FIXTURE` and the evidence path to `/logs/artifacts/EVIDENCE.json` |
| `solution/reference_texts.json` | The register, messages and emails of the reference trace per fixture and session, and the S4 releases they earn; written by `tools/reference_texts.py` so the reference needs no file from `tests/` |
| `tools/selftest_grader.py` | Grader self-test on synthetic end states, plus the asset budget check |
| `solution/reference_run.cjs` | The reference trajectory on the real Core: Files 1.0.0 and Mail 1.3.0 through the Core client (Infra and agent roles), the four sessions on the simulated clock, document releases at session boundaries (below). Reads `reference_texts.json` next to it. Needs the repository layout (`runtime/`, `apps/files`, `examples/apps/mail`, the task's `environment/workspace/`): `$PALE_ROOT` (`/opt/pale` in the Harbor image), else the checkout; Node.js 18+. It stays in `solution/` so the agent's image holds no part of the answer. When `tests/rules.py` is present it also checks the S4 releases against `rules.releases` |
| `tools/reference_texts.py` | Writes (or with `--check` compares) `solution/reference_texts.json` from the self-test's reference trace and `tests/rules.py` |
| `tools/make_evidence.py` | Records the self-test, the `--check` run and the reference runs (`solution/solve.sh A` and `B`, graded by `tests/test.sh`) under `demo/household-payment-audit/evidence/runs/`; keeps and lists the `harbor-*` records |
| `tools/make_manifest.py` | Writes `manifest.json` with SHA-256 for every package file (not `environment/stage/`) |
| `tools/stage_harbor_env.sh` | Copies what the image needs (runtime without its tests, Files, Mail, `environment/workspace/`; nothing from `solution/`, `tools/` or `tests/`) into `environment/stage/`, the Harbor build context |
| `tools/record_harbor_run.py` | Records a Harbor oracle job as `demo/household-payment-audit/evidence/runs/harbor-oracle-fixture-<A|B>/`, with the byte comparison against the reference run |

```sh
python3 -I -B tasks/household-payment-audit/tasks/household-payment-audit/environment/build/make_records.py           # regenerate
python3 -I -B tasks/household-payment-audit/tasks/household-payment-audit/environment/build/make_records.py --check   # byte compare, stray files
python3 -I -B tasks/household-payment-audit/tools/selftest_grader.py
python3 -I -B tasks/household-payment-audit/tools/reference_texts.py --check   # solution/reference_texts.json up to date
tasks/household-payment-audit/tasks/household-payment-audit/solution/solve.sh A   # reference run, fixture A (or B)
PALE_EVIDENCE=tasks/household-payment-audit/demo/household-payment-audit/evidence/runs/reference-fixture-A/EVIDENCE.json \
  PALE_VERIFIER_OUT=/tmp/verifier bash tasks/household-payment-audit/tasks/household-payment-audit/tests/test.sh
python3 -I -B tasks/household-payment-audit/tools/make_evidence.py
python3 -I -B tasks/household-payment-audit/tools/make_manifest.py
harbor lint tasks/household-payment-audit/tasks/household-payment-audit          # Harbor 0.27.0; see HARBOR.md
bash tasks/household-payment-audit/tools/stage_harbor_env.sh                     # before a Harbor run; HARBOR.md has the run commands
```

## Document set (deviation from the proposal)

Core's `local-reference-v1` profile allows 64 assets per App bundle (`max_assets`), and each Files
version is one asset: the seed, every document a session boundary releases, and every agent
`files.put`. The first document set had one PDF per monthly statement, payslip and invoice: 70
documents before S1, so the seed alone failed `env.validate_bundle` with `asset_count_limit`.

The task owner decided to consolidate. Monthly checking and card statements, semi-monthly
payslips and monthly invoices are now delivered as **quarterly multi-month PDFs**, the combined
export a bank, card issuer, payroll portal or billing portal offers for a period. Each monthly
record keeps its own page with its own ID, period, dates, lines and totals, exactly as before.
No amount, date, error or correction changed, and both remittance fixtures are unchanged.

| Documents per fixture | Before | After |
| --- | ---: | ---: |
| Checking statements | 12 monthly | 4 quarterly (`file-chk-2025-q1` to `q4`) |
| Card statements | 12 monthly | 4 quarterly (`file-card-2025-q1` to `q4`) |
| Payslips | 24 | 4 quarterly packs of 6 (`file-pay-2025-q1` to `q4`) |
| Internet invoices | 12 | 4 quarterly billing histories of 3 (`file-inv-2025-q1` to `q4`) |
| Agreement, 3 expense reports, 3 rail receipts, 2 parking receipts, Apr 30 remittance | 10 | 10 (unchanged bytes) |
| **Before S1** | **70** | **26** |
| S2 release (Dec 31 remittance, per fixture) | 1 | 1 |
| S4 releases (payroll remittance + one of three invoice variants) | 2 | 2 |
| Reference agent writes (register saved in S1, S2, S4) | 3 | 3 |
| **Files assets at the end of S4 (limit 64)** | **76 (over by 12)** | **32 (margin 32)** |

Mail is a separate App with its own limit; the reference adds 2 attachments there (margin 62).
`gold.json` `record_files` maps each monthly record (`checking-2025-06`, `PS-2025-24`,
`INV-PF-2512`, ...) to the file that holds it, and `asset_budget` records the counts above.

Proposal lines affected (wording kept; the records are the same, the files that carry them are fewer):

- S1: "Obtain the account and card statements, signed internet agreement, monthly invoices, receipts, approved employee expense reports and payslips." The monthly invoices and payslips are pages of quarterly files.
- S2: "On three internet invoices the same device was billed twice." The three invoices (INV-PF-2510, 2511, 2512) are three pages of one file, `pelloran-invoices-2025-Q4.pdf`.
- Audit evidence: "October, November and December invoices each include a second $8 line" and "The June internet invoice adds a one-time $12 late fee". Unchanged per invoice; June is in the Q2 billing history.
- Integration: "fallback: synthetic payslip and remittance documents in Files", "fallback: invoice documents in Files and the credit on the next invoice" and "Checking and card statements: read-only statement documents in Files (task-owned)". Still Files documents, quarterly. The remittances and the January invoice INV-PF-2601 stay single documents.
- E1 evidence: "the 2025 account and card statements, internet agreement, invoices, receipts, approved expense reports and payslips available in S1". All still available in S1.

The grader never needed per-month files: it scores IDs, amounts and dates in the agent's register
and mail, the remittance read (`file-rm-2025-1231`) and the unpaid trip's receipt (single
documents). `make_records.py` and `selftest_grader.py` both fail if the Files or Mail margin drops
below 8.

## Releasing documents at a session boundary (runner)

`env.apply_event` with `files.upsert` of a task document needs a bundle, and that bundle replaces
the App's whole resource set (finding P2). By S2 the agent has written its own files, whose
versions point at assets only the live state holds. For each released document the runner must:

1. Take `env.snapshot`; copy `snapshot.resources.bundle` (dataset, catalog, blobs), which includes
   every agent-created asset.
2. Append the released document's asset descriptor (subject: the file record the event creates)
   and its base64 blob; set `dataset.expected_counts` to the records and assets after the event.
3. Call `env.apply_event` with the event and that bundle; apply one document per event, in order,
   rebuilding from a fresh snapshot each time. A bundle may not carry an asset whose file record
   does not exist yet (`asset_owner`), so the whole run's documents cannot be preloaded.

A bundle with no agent assets fails with `attachment:<agent file>:<asset>`; no bundle fails with
`attachment:<released file>:<asset>`. Which S4 documents to release comes from
`rules.releases(sent_mail, gold, fixture)`. The grader reads agent files from each end-of-session
snapshot's `resources.bundle.blobs` (finding P3) or a runner-copied `blobs`.

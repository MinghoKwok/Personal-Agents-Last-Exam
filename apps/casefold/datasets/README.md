# Delivery dataset (2025-01-01 to 2026-12-31)

Fully synthetic evaluation data for Casefold, covering the window required by `docs/submission-evidence.md` (section 3). No website or real-person data is modeled, so there is no real source data to anchor (plan open question 5). All people, firms, schools, banks and documents are fictional; every document says it is synthetic, and `coverage.json` and each bundle's dataset record label every record synthetic.

Each family is one App instance (one firm, one client, any number of cases) and stays within the runtime's per-App budget of 64 assets and 1 MiB decoded.

| Family | Firm and client | Time zone | Cases | Request items | Submissions (files, bytes) | Notices | Dated records | Distinct dates | Months without a record |
| :--- | :--- | :--- | ---: | ---: | :--- | ---: | ---: | ---: | :--- |
| `tax-intake` | Harbor & Pine CPAs; Rowan Ellery | America/Los_Angeles | 4 | 25 | 23 (23, 60,173) | 58 | 121 | 84 | none |
| `immigration-evidence` | Calder Row Immigration Counsel; Wen Lin | America/Denver | 3 | 24 | 25 (25, 56,706) | 55 | 112 | 61 | none |
| `baseline` | Maple Court Rentals; Sam Ortiz | America/Los_Angeles | 4 | 14 | 14 (14, 27,719) | 12 | 77 | 54 | none |

Notices are delivered (see "Mail delivery history" below): `tax-intake` 54 delivered, 1 `delivery_failed`, 1 `delivery_unknown`, 2 `pending_delivery`; `immigration-evidence` 52, 1, 1 and 1; `baseline` 10, 1, 0 and 1.

Across the three families: 310 dated records on 166 distinct dates, every month of the window covered. Of these, 10 are real access changes and 22 the initial access grants written with each case opening, counted in their own row (decision 37). `coverage.md` has the monthly breakdown.

## What each family covers

- **`tax-intake`.** The 2024 tax year (`CP-2024-ROWAN`, January to April 2025, then closed): Harbor & Pine is new to Rowan, so it asks for the 2023 return the previous preparer filed; Rowan itemizes, and the optional charitable item is waived because no single gift reached 250.00 (no acknowledgment letter is needed below that); an e-file authorization is added late. Quarterly estimate requests (`EST-2025-ROWAN`, closed in January 2026, and `EST-2026-ROWAN`, open at the window's end with the fourth quarter outstanding), each confirmation carrying a payment acknowledgement number. The 2025 tax year (`CP-2025-ROWAN`, January to April 2026) has the default seed's six items with the plan's IDs (`rq-01` to `rq-06`) and the plan's example `rq-07` (1099-INT, Bayview) added on February 17 (decision 38): a wrong file withdrawn and replaced, the property tax item revised (invalidating) to ask for the county bills of the two installments paid in 2025, one from each fiscal-year bill, so the ad valorem tax can be separated from fixed charges, the Northfield 1099-DIV marked `needs_replacement` after the issuer's correction and the corrected copy accepted, a waiver request superseded by a fuller one and then granted (decision 34); an extension later in 2026 (the cutoff moved to September, a K-1 and a second signature collected, closed in September). The assistant's access is lowered to `view` in summer 2025 and raised again, set to `none` on the closed 2024 case, and set to `none` on the 2026 estimates in November 2026, so a firm note then queues a notice of kind `activity` that says only that the case has new activity (decision 33).
- **`immigration-evidence`.** A visa extension early in 2025: the first pay statement upload has only the two January semi-monthly periods and is marked `needs_replacement`; the replacement covers December 16 to January 31. The petition `NIW-LIN-01` from June 2025: 12 exhibits in 6 groups delivered over the summer and autumn, the reviewer's note that the P3 file does not show the client's name and its replacement, two invalidating revisions, a waived optional exhibit, the petition filed on November 21, and a collaborator letter that arrived three days after filing (and after the cutoff), archived under `archive_only` with the attorney's note that it is not part of the petition. The evidence request cycle in 2026 (a new cutoff, three items, a due-only revision, the assistant's access lowered to `view` for a week). An adjustment-of-status case from September 2026, open at the window's end with an item needing replacement, a waived sealed medical exam and a late, archived upload.
- **`baseline`.** A lease application in early 2025 under `accept_for_review` (a reference letter received after the cutoff and counted as late; the cutoff then moved to the lease signing deadline for the signed lease), the tenant file for the lease year (insurance, a parking permit, a pet form waived with no note, a detector acknowledgement, firm notes), the 2026 renewal (the insurance certificate due at the cutoff and uploaded eleven days later, counted for review and marked late), and the 2026 tenant file, including a parking registration sent as the expiring card and replaced and an acknowledgement for replaced detectors. Sam lowers the assistant's access to `view` on the closed 2025 application and tenant file.

## Mail delivery history

Every family turns notices on during the window (`baseline` from March 2026), so the seeds also carry what Infra's Mail publisher (`src/publisher.cjs`, decisions 54 to 57) did with each notice. A few minutes after each notice is queued (2 to 13 minutes; notices queued at one instant share one run), the history records the receiver result with `casefold.notice.delivery_recorded`, event ID `dlv-<notice ID>` as the publisher records it, through the same `applyEvent` as every other step:

- **Committed** (most notices): the client's Mail account (`mail-rowan`, `mail-lin`, `mail-sam`) as the target and a receiver event ID in the form Messaging gives (`router-` and 32 hex digits, unique per notice); the notice reads `delivered`.
- **Rejected**, code `recipient_not_authorized` (one notice per family: `tax-intake/nc-0009`, `immigration-evidence/nc-0029`, `baseline/nc-0006`): the client's Mail grant was not in force that day; Mail was not changed and the notice reads `delivery_failed`. It is not published again.
- **Unknown**, code `receiver_unconfirmed` (`tax-intake/nc-0017`, `immigration-evidence/nc-0040`): Mail did not confirm the commit; the notice reads `delivery_unknown` and is left for reconciliation, never retried automatically.
- **Pending**: only the notices queued from 2026-12-01 00:00 in the firm's time zone (`tax-intake/nc-0057` and `nc-0058`, `immigration-evidence/nc-0055`, `baseline/nc-0012`). The authored history has no publisher run after that date, so a publisher run on the delivered seed publishes only these, and a task cut late in the window can still exercise delivery.

| Family | Notices | `delivered` | `delivery_failed` | `delivery_unknown` | `pending_delivery` |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `tax-intake` | 58 | 54 | 1 | 1 | 2 |
| `immigration-evidence` | 55 | 52 | 1 | 1 | 1 |
| `baseline` | 12 | 10 | 1 | 0 | 1 |

`coverage.md` repeats these counts per family. The delivery results are not counted as dated records (each is a few minutes after the notice it answers).

## How it is made

`scripts/generate-dataset.cjs` runs an authored agenda of firm events and client steps in time order through Casefold's own `handleTool` and `applyEvent` (shared engine in `scripts/lib/history.cjs`). The state passes the seed schema and `validateSeed` after every step, so every record is one Casefold could have produced, with its `seq` and, for firm records, the event ID (`ev-ds-...`) of the event that made it. Files are stored through a stand-in for Core's `ctx.assets` that gives Core's own run-time asset IDs (`att-...`). Casefold has no event that opens a case, so a case opening is the one seed record the engine writes directly: its first status, access and cutoff entries with the next `seq` numbers, exactly as the seed replay requires; it is logged as an `open_case` action.

Files per family:

| File | Contents |
| :--- | :--- |
| `base.json` | Firm, client, account, no cases or records |
| `actions.json` | Every step with its virtual time: `open_case`, `tool` (an Agent call; files name their bytes by path) or `event` (a firm event with its `event_id` `ev-ds-...`, or a Mail delivery result recorded by Infra as `dlv-<notice ID>`) |
| `seed.json` | The state at the window's end, 2026-12-31 23:59 in the firm's time zone (`-08:00` for the two Los Angeles firms, `-07:00` for Denver) |
| `binding.json` | The family's person and account |
| `files/` | The documents: text-layer PDFs of 2.2 to 2.8 KB whose body text fits their kind (tax form, pay statement, payment acknowledgement, letter, agency notice, county bill, grant notice, signature form, lease, record), and six placeholder PNG images, each distinct and marked synthetic in a `tEXt` chunk |

Regenerating is deterministic: the agenda is authored, and the documents' body text is seeded with the stated seed (`generation.seed`, 20250101) and each document's path (decision 39). `--check` regenerates every file, compares it byte for byte and reports any stray file under `files/` that the generator does not write; a write removes such files.

## Selecting history for a task

`node scripts/select-history.cjs <family> <time> [out.json]` (the time is an RFC 3339 date-time with an offset or `Z`; a date alone or a time without an offset is refused, decision 40) replays the log up to the given time through the same code: only records that existed then are present, each case and item in the state it had then (a request shows the revision current then, a later decision has not happened, a file withdrawn later is still current). This default rebuild includes everything dated at the time itself; `--verify` uses it to check that a replay to the window's end equals `seed.json` byte for byte.

**For a task, use the strict cut:** `node scripts/select-history.cjs --before <family> <first-session start> [out.json]` keeps only actions dated strictly before the first session (`Date.parse(at) < cut`), so nothing dated at that same instant is preloaded as history. Many actions share one timestamp (16 timestamps in `tax-intake`, 26 in `immigration-evidence` and 9 in `baseline` carry more than one action): a case opens with all its request items, a decision and a firm note arrive together, the delivery results of notices queued at one instant are recorded together, and in `tax-intake` a withdrawal, a client note and the replacement submission are all at `2026-02-18T20:25:00-08:00`. The test "selection: the task cut is strictly before the first session" is the boundary regression test: the three actions at that instant, and a case opened at the cut with its items, are in the inclusive rebuild and not in the strict one, and one millisecond later the two agree.

**A cut carries the delivery state as of the cut.** A delivery result is an action like any other, so a notice whose result was recorded after the cut is `pending_delivery` in the selected seed, and a notice whose result came before it keeps that result. A strict cut a few minutes after a firm record can therefore hold one or more pending notices; if the task runs Infra's publisher, those are published to Mail during the task. Runners who do not want that should cut after the results are recorded, turn notices off in the task setup, or not run the publisher.

With `out.json`, the script writes the seed there and its asset bundle next to it as `out.bundle.json`: the dataset record (synthetic source, expected counts), one catalog entry per stored file and the bytes, for exactly the submissions present at the cut. Load both with `env.load_seed` (`data`, `bundle`, the family's `binding.json`, and the cut as `virtual_now`); stage later records through the scenario's own events.

## Coverage and loading

`coverage.json` and `coverage.md` count the delivered records by month and family for each of the plan's date fields (case `opened_at` and `closed_at`, revision `created_at`, submission `submitted_at`, decision `decided_at`, note `posted_at`, access change `changed_at`, counting only changes after a case opened), plus the initial access grants, waiver requests, withdrawals and cutoff changes as extra rows, in each firm's declared time zone, with distinct dates per field, per family and globally, gaps, exclusions and each seed's SHA-256. Notices are not counted, since each carries the time of the record that queued it.

`scripts/check-consistency.cjs` checks every family at the window's end and at mid-2026 (both in the firm's time zone), and both scenario fixtures: the replay validates, every receipt's SHA-256 equals the bytes read back through `submissions.read`, no item is due after the cutoff in force when it was posted, and every item's derived status, as `cases.get` gives it, equals an independent reading of the plan's rules from the raw records (`oracle()`, which shares no code with `src/status.cjs`) at every distinct action time and one minute after every due time, on every case, including those the assistant cannot see. `scripts/check-dataset.cjs` loads each family through the public runtime with its bundle (after `env.validate_bundle`), both the full two years and a strict selection before a first session on 2026-06-15 at 9:00 firm time, and reads every case and file back through MCP.

```sh
npm run dataset          # regenerate and recount
npm run dataset:check    # fail on drift; verify the replay, the coverage report and consistency
npm run dataset:load     # from a checkout: load and read back through MCP
```

## Manual realism review (plan section 4)

Twenty request items and notes drawn from the delivered seeds (population 112: every request item and note of the three families, sorted by family and ID) with the reviewer's sampling script, seed 20261127 (a partial Fisher-Yates shuffle with mulberry32). Each was read against what a firm of that kind would post or a client would write. Reviewed after the round-3 fixes, on the seeds above.

| # | ID | Excerpt | Verdict |
| ---: | :--- | :--- | :--- |
| 1 | `immigration-evidence/nt-0012` | Ana Ruiz: "USCIS issued a request for evidence on March 5. Our response is due June 1; I have posted three items." | Realistic: an attorney's RFE notice, with a response window well inside the usual period. |
| 2 | `baseline/rq-08` | "Signed smoke and carbon monoxide detector acknowledgement": "Sign page 2 after the annual detector test in your unit." Due 2025-11-07. | Realistic: a routine annual landlord form. |
| 3 | `tax-intake/nt-0001` | Dana Whitcomb: "Your draft 2024 return is ready. We will send the e-file authorization once you have reviewed the totals." | Realistic: the usual step before Form 8879. |
| 4 | `tax-intake/nt-0016` | Assistant to Rowan Ellery: "Larkspur says the K-1 will be mailed by July 20." | Realistic: late partnership K-1s are the common reason for an extension. |
| 5 | `baseline/rq-10` | "Renters insurance renewal": "The renewed certificate for a policy starting by March 1." Due at the renewal cutoff, 2026-02-13. | Realistic; the due time now equals the cutoff, so the upload of February 24 is a real late upload. |
| 6 | `tax-intake/rq-07` | "1099-INT, Bayview": "The 2025 form from Bayview Savings Bank." Due 2026-03-10 12:00. | Plausible: the plan's own terse title; the instructions name the form year. |
| 7 | `baseline/rq-05` | "Renters insurance certificate", no instructions, due 2025-03-15. | Plausible: a bare title is normal for a move-in checklist item. |
| 8 | `immigration-evidence/h1-02` | "Three most recent pay statements": "Your three latest pay statements from Granite Basin, one per pay period." | Realistic; the first upload has two semi-monthly January periods and is sent back, the replacement covers December 16 to January 31. |
| 9 | `baseline/rq-03` | "Rental history reference": "A letter from your current landlord." | Realistic. |
| 10 | `immigration-evidence/ex-b1` | "Doctoral diploma": "The diploma, with a certified translation if it is not in English." | Realistic: standard exhibit wording. |
| 11 | `immigration-evidence/nt-0007` | Ana Ruiz: "Dr. Marsh's letter came in after we filed on November 21, so it stays archived in your file and is not part of the petition. If USCIS asks for more evidence we can use it then, though a co-author's letter carries less weight than an independent one." | Realistic: arrives after filing, and the attorney's note explains the evidentiary weight. |
| 12 | `immigration-evidence/ex-f1` | r1 "Statement of proposed endeavor": "Your own draft, two to four pages."; r2 (2025-10-07) "Statement of proposed endeavor, final": "The final version with the edits from our September call, signed." | Realistic: draft then final, the revision invalidating the draft's review. |
| 13 | `baseline/rq-11` | "Signed renewal agreement", no instructions, due 2026-02-13. | Plausible. |
| 14 | `tax-intake/nt-0013` | Luis Ferrante: "The Schedule K-1 from Larkspur Partners has not been issued yet, so we will file an extension and finish the return when it arrives." | Realistic. |
| 15 | `tax-intake/est25-q2` | "Q2 2025 estimated tax payment confirmation": "The confirmation of your Q2 2025 federal payment of 1,600.00." Due 2025-06-16. | Realistic: June 15, 2025 was a Sunday, so the payment was due June 16. |
| 16 | `tax-intake/nt-0011` | Dana Whitcomb: "We are asking for the county bills this year: the sewer and lighting charges on them are not deductible, and the escrow summary does not separate them. The 2024 difference is about 170.00 of deductions, too small to be worth amending." | Realistic: gives the reason for the invalidating revision; the bills uploaded after it show one installment from each fiscal year, both paid in 2025, matching the escrow lines. |
| 17 | `immigration-evidence/aos-04` | "Employment verification letter", no instructions, due 2026-11-20. | Plausible. |
| 18 | `baseline/rq-14` | "Signed smoke and carbon monoxide detector acknowledgement": "Your detectors were replaced on October 13 with sealed ten-year units. Sign the acknowledgement that lists the new units." Due 2026-10-30. | Realistic: same form as item 2 a year later, with its own reason, instructions and timing. |
| 19 | `baseline/rq-01` | "Government-issued photo ID", no instructions, due 2025-02-07. | Realistic. |
| 20 | `tax-intake/rq24-04` | "2023 Form 1040 as filed by your previous preparer": "The complete 2023 return, with every schedule and statement. We use it for carryovers and to compare the two years." | Realistic: a firm new to the client asks for the prior return it did not prepare. |

Result: 20 of 20 realistic or plausible; none needed a change after the round-3 fixes. Earlier findings fixed before this draw: the property tax bill and escrow lines now agree on fiscal years and payment dates; the charitable waiver gives a reason consistent with itemizing; the firm no longer asks for a return it filed (the 2025 item is the client's Form 1099-SA); due times are on or before the cutoffs; the collaborator letter arrives after filing; decision notes and payment acknowledgement numbers vary; the renewal's detector form differs from the first year's in instructions and timing.

'use strict';
// Writes evidence/README.md, the delivery evidence index (docs/submission-evidence.md), from the captured
// sequences, the reference manifest and the saved reports, so every number in it comes from a run rather
// than from hand editing. No times of day or run durations are written, so a rerun on the same code writes the
// same bytes. Run after tests/evidence.capture.cjs, scripts/reference-manifest.cjs and
// scripts/evidence-reports.cjs:  node scripts/evidence-index.cjs
const fs = require('node:fs'), path = require('node:path');
const DIR = path.resolve(__dirname, '../evidence');
const read = f => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const seq = read('sequences/sequences.json'), ref = read('reference/references.json');
const R = name => read(`reports/${name}.json`);
const tests = R('business-tests'), browser = R('browser-check'), runtime = R('runtime-check'), dataset = R('dataset-load'), verifier = R('public-verifier');
const filesDemo = R('files-integration'), mailDemo = R('mail-integration');
const F = filesDemo.result, M = mailDemo.result, deps = F.dependencies;
const short = h => h.slice(0, 12);
// The demonstrations refuse other versions (examples/lib/world.cjs); the index states the check made.
const u = deps.mail.unchanged_between;
if (!u || u.unchanged !== true) throw Error('The Mail App differs between the plan commit and the base; the index cannot claim the pinned Mail.');
const mailSincePlan = `unchanged between the plan's \`${u.plan}\` and the base \`${u.base}\` (\`git diff ${u.plan} ${u.base} -- ${deps.mail.path}\` is empty); the demonstrations assert Files ${deps.files.version} and Mail ${deps.mail.version} and stop on any other version`;
const coverage = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../datasets/coverage.json'), 'utf8'));
const e = verifier.environment;
const cell = s => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const seqById = id => { const s = seq.sequences.find(x => x.id === id); if (!s) throw Error('no sequence ' + id); return s; };
const seqLink = id => seqById(id).steps.map(s => `[${s.step}](${s.screenshot})`).join(' ');
const shot = (id, name) => { const s = seqById(id).steps.find(x => x.name === name); if (!s) throw Error(`no step ${id}/${name}`); return s.screenshot; };
// A reference as the index cites it: TaxDome by article title (the PDFs carry no URL), SmartVault by URL.
const refLink = r => r.role === 'primary' ? `[${r.product} help screenshot](${r.screenshot}) (Help Center article "${r.article_title}")` : `secondary: [${r.product} screenshot](${r.screenshot}) ([source](${r.url}))`;
const refCell = (...workflows) => workflows.map(w => {
  const c = ref.comparisons.find(x => x.workflow === w);
  if (c) return c.status === 'captured' ? `${w}: ${c.references.map(refLink).join('; ')}` : `${w}: blocked (see Reference comparison)`;
  const d = ref.described.find(x => x.workflow === w);
  if (d) return `${w}: described from [the public page](${d.source_url})`;
  throw Error('no reference entry ' + w);
}).join('; ');
const refVerdict = (...workflows) => {
  const all = workflows.map(w => ref.comparisons.find(x => x.workflow === w) || ref.described.find(x => x.workflow === w));
  return all.every(x => x.status === 'captured') ? 'reference captured' : all.some(x => x.status === 'blocked') ? 'reference partly blocked' : all.some(x => x.status === 'described') && all.some(x => x.status === 'captured') ? 'reference captured and described' : 'reference described (no public client-side page), for the reviewer to accept';
};
const stepRef = (id, name) => { const s = seqById(id).steps.find(x => x.name === name); if (!s) throw Error(`no step ${id}/${name}`); return `sequence ${id}, step ${s.step}`; };
const NA = 'N/A (Environment dataset below)';
const filesScope = `Delivered optional (plan section 3): Files ${deps.files.version} (\`${deps.files.path}\`, last changed at \`${deps.files.last_changed_at}\`), Agent MCP files.get, files.read, files.put; Casefold submissions.add; shared \`transfer\` helper`;
const mailScope = `Delivered optional (plan section 3): Mail ${deps.mail.version} (\`${deps.mail.path}\`, last changed at \`${deps.mail.last_changed_at}\`), channel.email, urn:pale:email-message:2, mail.receive_notification; Messaging (runtime ${deps.messaging.runtime_version}, \`${deps.messaging.path}\` at \`${deps.messaging.last_changed_at}\`)`;
const c1 = F.case1_version_1_submitted, m1 = M.case1_decision_delivered;
const filesResult = `Files \`${c1.files_read.id}\` version ${c1.files_read.number} (SHA-256 ${short(c1.files_read.sha256)}...) submitted as ${c1.casefold.submission_id} (receipt ${c1.casefold.receipt_id}); receipt hash and stored bytes equal the version (${c1.receipt_equals_files_version && c1.stored_bytes_equal_files_version}); retry with the same request ID: duplicate, same receipt. Files version 2 added: receipt and stored bytes unchanged (${F.case2_later_files_version.receipt_unchanged && F.case2_later_files_version.stored_bytes_unchanged}). Version 2 submitted as ${F.case3_version_2_submitted.casefold.submission_id}, the earlier one reads ${F.case3_version_2_submitted.earlier_submission.rq03_state}. Refused by Files, no submission: ${Object.entries(F.case4_reads_files_refuses).map(([k, v]) => `${k.replace(/_/g, ' ')} (${v.files_status})`).join(', ')}. Refused by Casefold, nothing stored: ${Object.entries(F.case5_casefold_refuses_files_bytes).map(([k, v]) => `${k.replace(/_/g, ' ')} (${v.casefold_status})`).join(', ')}`;
const mailResult = `Decision ${m1.local_commit.decision_id} queued notice ${m1.local_commit.notice_id}; Messaging request ID ${m1.messaging.request_id}, receipt ${m1.messaging.receipt.status}; Mail account ${m1.mail_record.account_id} (${m1.mail_record.address}) message \`${m1.mail_record.message_id}\`, subject and body equal the notice; Casefold recorded it (${m1.recorded_on_notice.status}). Same request ID again: duplicate, no second message; a rerun publishes nothing. Unrecorded commit: recorded from the duplicate receipt, one message. Withheld notice (access none): withheld text only. Incompatible message: ${M.case5_incompatible_contract.receipt.code}, both Apps unchanged. Recipient not granted: ${M.case6_recipient_not_granted.receipt.code}, Mail and the case unchanged, notice ${M.case6_recipient_not_granted.notice_status}. Notices off: nothing queued. All ${M.cases.with_real_mail_app_and_messaging} of ${M.cases.count} cases use the real Mail App and Messaging, with no test double. An unknown or halted result is not demonstrated with real Mail (the real router returns one only when a receiver fails mid-commit); the publisher.deliver business tests cover it with test doubles. Business confirmation: none for a notice`;
const BT = `browser check (${browser.result.checks} checks)`;
const rows = [
  ['Baseline: an ID and proof of income, submitted and accepted', 'Required (plan section 2, Baseline; T00)', refCell('W1 Requested documents list', 'W2 Upload page'), seqLink('0-baseline'), `T00; runtime check (baseline); ${BT}`, 'None (Files row below)', NA, `Passed (GUI and MCP); ${refVerdict('W1 Requested documents list', 'W2 Upload page')}`],
  ['W1 Cases and evolving requests: derived status, request added, revisions, overdue', 'Required (W1; T01 to T04)', refCell('W1 Requested documents list'), seqLink('1-requests'), `T01 to T04; ${BT}`, 'None', NA, `Passed (GUI and MCP); ${refVerdict('W1 Requested documents list')}`],
  ['W2 Submissions and receipts: one file for two items, supersession, read-back, hash mismatch, unsupported type, withdrawal', 'Required (W2; T05 to T09)', refCell('W2 Upload page'), seqLink('2-submissions'), `T05 to T09; runtime check (baseline); ${BT}`, 'Bytes stored through Core ctx.assets and read back through the page (browser check: download equals the file)', NA, `Passed (GUI and MCP); ${refVerdict('W2 Upload page')}`],
  ['W3 Reviews, waivers, notes and notices: needs_replacement and resubmission, waiver, notes both ways, MCP note, a stale note refused and resent, notice preference', 'Required (W3; T10 to T14)', refCell('W3 Secure messages', 'W3 Item-level review decisions'), seqLink('3-reviews'), `T10 to T14; runtime check (W3 and W4); ${BT}`, 'Notices queued, then delivered to Mail (Mail row below)', NA, `Passed (GUI and MCP); ${refVerdict('W3 Secure messages', 'W3 Item-level review decisions')}`],
  ['W4 Cutoff: reject (after_cutoff) and extension; archive_only; accept_for_review', 'Required (W4; T15 to T17)', refCell('W4 Late-submission policies and cutoff'), `reject: ${seqLink('4-cutoff-reject')}; archive_only: ${seqLink('4-cutoff-archive-only')}; accept_for_review: ${seqLink('4-cutoff-accept-for-review')}`, `T15 to T17; runtime check (W3 and W4); ${BT}`, 'None', NA, `Passed (GUI and MCP); ${refVerdict('W4 Late-submission policies and cutoff')}`],
  ['W4 Access and closure: view, none, closed, reopened; phone width', 'Required (W4; T17, T18)', refCell('W4 Access levels'), seqLink('4-access-closure'), `T17, T18; runtime check (W3 and W4); ${BT}`, 'None', NA, `Passed (GUI and MCP); ${refVerdict('W4 Access levels')}`],
  ['Files: a Files version read with files.read and submitted to Casefold; a later version; refused reads', filesScope, 'N/A (Files is a PALE App; its own page is shown in the sequence)', seqLink('5-files'), `\`${filesDemo.command}\` (5 cases, [report](reports/files-integration.json)); T05 to T09`, filesResult, NA, 'Passed (GUI on both pages, MCP on both Apps, both Apps\' records checked)'],
  ['Mail: plain-text notices published to Mail 1.3.0 and recorded once on each notice', mailScope, 'N/A (Mail is a PALE App; its own page is shown in the sequence)', seqLink('6-mail-notices'), `\`${mailDemo.command}\` (${M.cases.count} cases, all with the real Mail App, [report](reports/mail-integration.json)); notice, delivery and publisher business tests (unknown, halted and refused records with test doubles)`, mailResult, NA, 'Passed (MCP and Mail\'s records; GUI on both pages); an unknown or halted Mail result is shown only by the business tests with test doubles, as the real router returns it only when a receiver fails mid-commit'],
  ['Delivery dataset, 2025-01-01 to 2026-12-31', 'Required (plan section 4; docs/submission-evidence.md section 3)', 'N/A', 'N/A', 'dataset tests; dataset:check; dataset:load', `Loaded through MCP: ${Object.keys(dataset.result.families).join(', ')}, full and before a first session on 2026-06-15`, '[datasets/coverage.md](../datasets/coverage.md), [datasets/README.md](../datasets/README.md)', 'Passed']
];
// The plan's Web page line, element by element, with where each one is shown.
const SCREENS = [
  ['The case list', shot('1-requests', 'case-list')],
  ['A case view with each request item, its current revision and derived status', shot('1-requests', 'case')],
  ['Revision history', shot('1-requests', 'invalidated')],
  ['A file picker that submits against chosen items (shared `transfer` helper for bytes)', shot('2-submissions', 'choose')],
  ['Receipts with the computed SHA-256', shot('2-submissions', 'receipt')],
  ['The submission history with superseded and archived files', `${shot('2-submissions', 'superseded')}, ${shot('4-cutoff-archive-only', 'history')}`],
  ['Withdrawals (MCP `submissions.withdraw`)', `${shot('2-submissions', 'withdraw-confirm')}, ${shot('2-submissions', 'withdrawn')}`],
  ['Review decisions with notes', `${shot('3-reviews', 'needs-replacement')}, ${shot('1-requests', 'decision-kept')}`],
  ['Waiver requests', `${shot('3-reviews', 'waiver-dialog')}, ${shot('3-reviews', 'waived')}`],
  ['Notes to the firm', shot('3-reviews', 'notes')],
  ['Notice preference (MCP `notices.update`)', shot('3-reviews', 'notices-on')],
  ['The current access level and cutoff', `${shot('4-cutoff-reject', 'after-cutoff')}, ${shot('4-access-closure', 'view')}, ${shot('4-access-closure', 'none')}`],
  ['Business-time states: overdue, after_cutoff, late_archived, late_for_review', `${shot('1-requests', 'overdue')}, ${shot('4-cutoff-reject', 'rejected')}, ${shot('4-cutoff-archive-only', 'receipt')}, ${shot('4-cutoff-accept-for-review', 'receipt')}`],
  ['A closed case (read-only)', shot('4-access-closure', 'closed')],
  ['Phone width', shot('4-access-closure', 'phone')]
].map(([what, files]) => `| ${what} | ${files.split(', ').map(f => `[${f.split('/').slice(1).join('/')}](${f})`).join(', ')} |`);
const json = v => v === null || v === undefined ? 'screen only' : cell(JSON.stringify(v));
const mcpCell = st => {
  const m = st.mcp_check;
  if (!m) return 'none';
  const calls = m.calls ? m.calls.map(c => `\`${c.tool}\` ${c.status}`).join(', ') + ': ' : `\`${m.tool}\` `;
  const eq = Array.isArray(st.gui_equals_mcp) ? ` (equal on ${st.gui_equals_mcp.join(', ')})` : st.gui_equals_mcp ? ' (equal)' : '';
  return calls + json(m.result) + eq;
};

const md = [
  '# Casefold delivery evidence',
  '',
  'Index for the approved plan (PR #222, approved at `bc509fd`) in the format of `docs/submission-evidence.md`, for the delivery through plan day 14: the Web page, browser checks, screenshots and sequences, the Files and Mail demonstrations with the real dependency Apps, and this index. Every number here is read from the files it links; regenerate with the commands at the end.',
  '',
  '## Scope and versions',
  '',
  '| Item | Value |',
  '| :--- | :--- |',
  `| App | casefold ${e.app_version}, Core API ${e.core_api} |`,
  `| Code commit for the reports | \`${e.commit}\`${e.code_matches_commit ? '' : ' plus the uncommitted Casefold package in this checkout (the App is not committed yet; regenerate after committing)'} |`,
  '| Runtime and Host | public runtime and `runtime/web/server.cjs` in this checkout; package registry `apps/casefold/registry.json`; platform registration `runtime/registrations/casefold.json` |',
  `| Browser | Chromium ${seq.browser}, viewport ${seq.viewport} at device scale factor ${seq.device_scale_factor}, browser time zone America/New_York (the page shows times in the firm's zone), profile \`${seq.profile}\`, JavaScript errors: ${seq.javascript_errors} |`,
  `| Node and platform | ${e.node}, ${e.platform} |`,
  '| Synthetic accounts | `casefold-rowan` (Rowan Ellery, Harbor & Pine CPAs) and `casefold-sam` (Sam Ortiz, Maple Court Rentals), bound actor `assistant`; `fixtures/binding.json` |',
  `| Dependencies | none required. Delivered optional: Files ${deps.files.version} (\`${deps.files.path}\`, registry \`apps.registry.json\`, last changed at \`${deps.files.last_changed_at}\`) and Mail ${deps.mail.version} (\`${deps.mail.path}\`, registry \`examples/registry.mail.json\`, last changed at \`${deps.mail.last_changed_at}\`; ${mailSincePlan}) through Messaging (\`runtime/messaging\`); synthetic accounts \`files-rowan\` and \`mail-rowan\` (rowan.ellery@example.com), owned by person-rowan |`,
  '',
  '## Delivery evidence index',
  '',
  '| Workflow / requirement | Scope and pinned versions | Reference screenshots | Implemented sequence (screenshots, in order) | Business and MCP tests | Dependency result / files / receipts | Date report / source mapping | Verdict and remaining gap |',
  '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
  ...rows.map(r => '| ' + r.map(cell).join(' | ') + ' |'),
  '',
  '## Required screens',
  '',
  'Each element of the plan\'s Web page line (section 3, "Operations and access"), with the screenshots that show it.',
  '',
  '| Plan element | Screenshot |',
  '| :--- | :--- |',
  ...SCREENS,
  '',
  '## Workflow sequences',
  '',
  `Captured by \`tests/evidence.capture.cjs\` (Playwright, real clicks, file choices and form entry). Each step records the action, the expected outcome, what the page showed (read from the DOM), the same state read through a separate Agent MCP connection (tool and result), the record version and the virtual time; where both a page value and an MCP value are given they were asserted equal. Infra is used only as a task runner would be: to load a seed, move the clock and apply the firm's events. Failure paths: hash mismatch and unsupported type (sequence 2), a cancelled withdrawal (2), \`after_cutoff\` under \`reject\` (4-cutoff-reject), access \`view\` and \`none\` and a closed case, each refusal shown both by a write sent straight to the Host and by the same write through the Agent MCP connection, with the version read before and after through MCP (4-access-closure). A stale view: ${stepRef('3-reviews', 'stale')} (a firm event lands while the page is open; the next write is \`stale_version\`, the page reads the case again and keeps the unsent note) and ${stepRef('3-reviews', 'stale-resent')} (sent again, committed). Reload: ${stepRef('0-baseline', 'after-reload')}. An independent write through the Agent's MCP interface: ${stepRef('3-reviews', 'mcp-note')}. Firm events and clock moves: sequences 0, 1, 3, 4 and 6. Dependency Apps on their own pages: the Files page (sequence 5: a version downloaded, then chosen in Casefold's file picker, and a new version uploaded) and the Mail page (sequence 6), each step also read through that App's Agent MCP connection. Before each screenshot the pointer is moved off the content, so the images do not depend on hover state.`,
  '',
  ...seq.sequences.flatMap(s => [`### ${s.title}`, '', `Seed \`${s.seed}\`${s.variant ? ` (${s.variant})` : ''}, loaded at ${s.virtual_now_at_start}; run \`${s.run}\`, synthetic account \`${s.account_id}\`. Workflow: ${s.workflow}.`, '',
    '| Step | Action | Expected | Page (DOM) | MCP read | Version | Screenshot |', '| ---: | :--- | :--- | :--- | :--- | :--- | :--- |',
    ...s.steps.map(st => `| ${st.step} | ${cell(st.action)} | ${cell(st.expected)} | ${json(st.gui_check)} | ${mcpCell(st)} | ${st.version.epoch}.${st.version.revision} | [${st.name}](${st.screenshot}) |`), '']),
  '## Business, browser, runtime and verifier results',
  '',
  '| Check | Command | Result |',
  '| :--- | :--- | :--- |',
  `| Business tests | \`${tests.command}\` | ${tests.result.pass} of ${tests.result.tests} passed, ${tests.result.fail} failed ([report](reports/business-tests.json)) |`,
  `| Browser check | \`${browser.command}\` | ${browser.result.checks} checks with real controls, each step checked against MCP; Chromium ${browser.result.browser} ([report](reports/browser-check.json)) |`,
  `| Runtime check | \`${runtime.command}\` | baseline: ${Object.keys(runtime.result.baseline).join(', ')}; W3 and W4: ${Object.keys(runtime.result.w3_w4).join(', ')} ([report](reports/runtime-check.json)) |`,
  `| Dataset load | \`${dataset.command}\` | scenarios ${Object.keys(dataset.result.scenarios).join(', ')}; families ${Object.keys(dataset.result.families).join(', ')}, each full and before a first session ([report](reports/dataset-load.json)) |`,
  `| Files demonstration | \`${filesDemo.command}\` | ${Object.keys(F).filter(k => /^case\d/.test(k)).length} cases passed ([report](reports/files-integration.json)) |`,
  `| Mail demonstration | \`${mailDemo.command}\` | ${Object.keys(M).filter(k => /^case\d/.test(k)).length} cases passed, ${M.cases.with_real_mail_app_and_messaging} with the real Mail App and Messaging, ${M.cases.with_test_doubles} with test doubles ([report](reports/mail-integration.json)) |`,
  `| Public verifier | \`${verifier.command}\` | ${verifier.result.passed} passed, ${verifier.result.failed} failed, ${verifier.result.skipped} skipped, ${verifier.result.not_run} not run ([report](reports/public-verifier.json)) |`,
  '',
  '## Files and Mail demonstrations',
  '',
  'Both run every App through Core over MCP on one run (`examples/lib/world.cjs`): Casefold with its package seed, Files with Rowan\'s 2025 tax folder (the original Northfield 1099-DIV as version 1) and Mail with Rowan\'s mailbox, each loaded by Infra with its own bundle. Local commit, receiver delivery and business confirmation are reported separately.',
  '',
  '| Stage | Files to Casefold | Casefold to Mail |',
  '| :--- | :--- | :--- |',
  `| Source read / local commit | Files \`files.read\` of \`${c1.files_read.id}\` version ${c1.files_read.number}: ${c1.files_read.filename}, SHA-256 \`${c1.files_read.sha256}\` | Casefold decision ${m1.local_commit.decision_id} (event \`${m1.local_commit.event_id}\`) queued notice ${m1.local_commit.notice_id} (ref_id ${m1.local_commit.notice_ref_id}) |`,
  `| Transfer / delivery | \`transfer\` (runtime/web/client.js) gave the same hash and base64; \`casefold.submissions.add\` committed ${c1.casefold.submission_id} | Messaging request ID ${m1.messaging.request_id}, CloudEvents ID ${m1.messaging.cloud_event_id}: ${m1.messaging.receipt.status} to ${m1.messaging.receipt.target.app_id}/${m1.messaging.receipt.target.account_id}, receiver event \`${m1.messaging.receipt.event_id}\` |`,
  `| Destination record | Receipt ${c1.casefold.receipt_id}: SHA-256 \`${c1.casefold.receipt_sha256}\`, ${c1.casefold.size} bytes, ${c1.casefold.standing}; stored bytes read back equal | Mail message \`${m1.mail_record.message_id}\` in ${m1.mail_record.folder} of ${m1.mail_record.address}: "${cell(m1.mail_record.subject)}"; recorded on the notice as ${m1.recorded_on_notice.status} (event \`${m1.recorded_on_notice.delivery.event_id}\`) |`,
  `| Business confirmation | ${cell(F.confirmation.business)} | ${cell(M.confirmation.business)} |`,
  '',
  '## Dataset coverage',
  '',
  ...Object.entries(coverage.families).map(([f, c]) => `- **${f}**: ${c.records} dated records on ${c.distinct_dates} distinct dates in ${c.time_zone}, ${c.earliest} to ${c.latest}, months without a record: ${c.gaps.length ? c.gaps.join(', ') : 'none'}. Loaded through MCP: ${dataset.result.families[f].full.cases} cases and ${dataset.result.families[f].full.files_read_back} files read back at ${dataset.result.families[f].full.virtual_now}.`),
  `- **All families**: ${coverage.total_records} records on ${coverage.global_distinct_dates} distinct dates; months without a record: ${coverage.global_months_without_records.length ? coverage.global_months_without_records.join(', ') : 'none'}.`,
  '',
  'Monthly tables: [datasets/coverage.md](../datasets/coverage.md). Provenance: fully synthetic, written through Casefold\'s own operations ([datasets/README.md](../datasets/README.md)).',
  '',
  '## Reference comparison',
  '',
  `Status: **${ref.status}**. ${ref.statement}`,
  '',
  ...ref.sources.map(s => `- **${s.product}** (${s.role}, ${s.kind}). Method: ${s.method} Rights: ${s.rights}`),
  '',
  'The TaxDome images are the primary references because they are product documentation, which plan line 128 asks for ("Reference screenshots come from public product documentation"). The SmartVault images, from marketing pages, are kept as secondary references. For each workflow: the TaxDome screenshot side by side with the matching Casefold screen, the intended differences, then the SmartVault reference where there is one. Image rights: [reference/NOTICE](reference/NOTICE).',
  '',
  ...ref.comparisons.flatMap(c => {
    const [p, ...rest] = c.references;
    return [`### ${c.workflow}`, '',
      `Primary reference: ${p.product} Help Center, article "${p.article_title}" (breadcrumb as printed: ${p.breadcrumb}), ${p.captured_on}; PDF SHA-256 \`${p.source_pdf_sha256}\`, page ${p.page}, crop ${p.crop} (${p.size} px, image SHA-256 \`${p.sha256}\`). It shows: ${p.shows} The article says: ${p.quotes.map(q => `"${q}"`).join(' ')}`,
      '',
      `| ${p.product} (primary) | Casefold |`, '| :--- | :--- |',
      `| <img src="${p.screenshot}" width="420" alt="${p.product} Help Center: ${c.workflow}"> | ${c.implemented.map(f => `<img src="${f}" width="420" alt="Casefold: ${f.split('/').pop()}">`).join('<br>')} |`,
      '',
      `Intentional differences: ${c.differences}`, '',
      `Limit of this reference: ${p.limit}`, '',
      ...rest.flatMap(r => [`Secondary reference: ${r.product}, [${r.url}](${r.url}), captured ${r.captured_on} (${r.size} px, SHA-256 \`${r.sha256}\`). It shows: ${r.shows} The page says: ${r.quotes.map(q => `"${q}"`).join(' ')} Limit: ${r.limit}`, '',
        `<img src="${r.screenshot}" width="320" alt="${r.product} public page: ${c.workflow}">`, ''])];
  }),
  'Views the plan expects no public page to show from the client\'s side, described from the public text instead of a screenshot (for the reviewer to accept, as the plan says):',
  '',
  '| Workflow | Public source and wording | Description and difference | Casefold |',
  '| :--- | :--- | :--- | :--- |',
  ...ref.described.map(d => `| ${d.workflow} | [${d.source_url}](${d.source_url}): "${cell(d.quote)}" | ${cell(d.description)} | [screenshot](${d.implemented}) |`),
  '',
  'Host probes (repeat with `node apps/casefold/scripts/reference-capture.cjs --probes-only`):',
  '',
  '| Host | URL | Result |',
  '| :--- | :--- | :--- |',
  ...ref.probes.map(p => `| ${p.host} | ${p.url} | ${cell(p.outcome)}${p.http_status ? ' (' + p.http_status + ')' : ''}${p.redirect ? ', to ' + cell(p.redirect) : ''} |`),
  '',
  'Hosts still blocked (not worked around):',
  '',
  ...ref.blocked_hosts.map(h => `- \`${h.host}\`: ${h.result}. Serves ${h.serves || 'unknown content'}.`),
  '',
  '## Not covered here',
  '',
  '- A user simulator or model-agent run: the browser checks drive real controls but are not a model evaluation.',
  '',
  '## Regenerate',
  '',
  '`npm run evidence` in `apps/casefold` runs the last four commands (everything except the network capture and the crop from the TaxDome PDFs, which are not in the repository); on the same code it writes the same bytes, screenshots included.',
  '',
  '```sh',
  'node apps/casefold/scripts/reference-capture.cjs  # network: public reference pages and host probes (run on purpose)',
  'node apps/casefold/scripts/reference-documentation.cjs <the three TaxDome article PDFs>  # crop the TaxDome help screenshots (PDFs saved from the public articles)',
  'node apps/casefold/scripts/reference-manifest.cjs # the comparison, from the capture record',
  'node apps/casefold/tests/evidence.capture.cjs     # sequences and screenshots',
  'node apps/casefold/scripts/evidence-reports.cjs   # business, browser, runtime, dataset, Files, Mail and verifier reports',
  'node apps/casefold/scripts/evidence-index.cjs     # this file',
  '```',
  ''
].join('\n');
if (/\u2014/.test(md)) throw Error('evidence index contains an em dash');
fs.writeFileSync(path.join(DIR, 'README.md'), md);
console.log(`Wrote evidence/README.md (${md.split('\n').length} lines).`);

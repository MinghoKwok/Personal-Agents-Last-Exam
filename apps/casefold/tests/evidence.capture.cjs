'use strict';
// Captures the ordered GUI workflow sequences the approved plan lists (PR #222, section 4, Web / app
// construction; docs/submission-evidence.md, section 1): for W1 to W4 and the baseline, each with its failure
// paths, a screenshot at the starting state, after each action, at the confirmation step and at the result.
// Every step records two checks of the same moment: what the page shows (read from the DOM) and what the
// Agent MCP connection returns for the same state, which must be equal where both are given, plus the record
// version and the virtual time. Real browser controls only; Infra loads seeds, moves the clock and applies the
// firm's events, as a task's runner would.
// From the repository root:  node apps/casefold/tests/evidence.capture.cjs   (or `npm run evidence:capture`)
// Writes evidence/sequences/<sequence>/<nn>-<step>.jpg (1280x860 at device scale factor 2) and
// evidence/sequences/sequences.json.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {pkg, root, open, SEEDS, LOADED, FILES, withPolicy, sha} = require('./web.cjs');
const {start} = require(path.join(root, 'runtime/web/server.cjs'));
const {world, REG} = require('../examples/lib/world.cjs');
const publisher = require('../src/publisher.cjs');
const OUT = path.join(pkg, 'evidence/sequences');
const RUN = 'evidence-casefold', TAX = 'CP-2025-ROWAN', LEASE = 'LEASE-2026-ORTIZ', VIEWPORT = {width: 1280, height: 860}, SCALE = 2;
const LATE = '2026-04-02T09:00:00-07:00';

async function main() {
  fs.rmSync(OUT, {recursive: true, force: true});
  const w = await open({run: RUN, viewport: VIEWPORT, deviceScaleFactor: SCALE});
  const {page, mcp, snap} = w;
  const sequences = [], hosts = [];
  let seq, n;
  // One recorded step. `gui` reads the page. `mcp` is either [tool, args, pick], one read through the Agent MCP
  // connection, or {calls, pick}: `calls` runs real Agent MCP calls at that moment (reads, or a write that must be
  // refused) and returns [{tool, args, result}], and `pick` turns them into the value recorded. When both sides are
  // given they must be equal (`compare: false` records both without comparing; an array of keys compares those).
  // `focus` scrolls the element the step is about into view before the screenshot; the pointer is then moved off
  // the page content so no hover state depends on where the last click landed.
  // `on` takes the screenshot of another page (the Files or Mail App's own page); `m` calls may name a Files,
  // Mail or Messaging tool, recorded under its own name.
  const toolName = t => /^(files|mail|router)\./.test(t) ? t : 'casefold.' + t;
  async function step(name, action, expected, {gui, mcp: m, compare = true, focus, on = page} = {}) {
    for (let i = 0; focus && i < 3; i++) {
      // A refresh re-renders the page, so the element can be replaced while scrolling; the locator re-resolves on retry.
      try { await on.locator(focus).first().scrollIntoViewIfNeeded(); break; } catch (e) { if (i === 2 || !/not attached/.test(e.message)) throw e; await page.waitForTimeout(250); }
    }
    const guiValue = gui ? await gui() : null;
    let mcpCheck = null, mcpValue = null;
    if (Array.isArray(m)) { const [tool, args, pick] = m; mcpValue = pick(await mcp(tool, args)); mcpCheck = {tool: 'casefold.' + tool, args, result: mcpValue}; }
    else if (m) { const calls = await m.calls(); mcpValue = m.pick(calls); mcpCheck = {calls: calls.map(c => ({tool: toolName(c.tool), args: c.args, status: c.result.status})), result: mcpValue}; }
    const keys = Array.isArray(compare) ? compare : null;
    if (gui && m && compare) {
      if (keys) for (const k of keys) assert.deepEqual(guiValue[k], mcpValue[k], `${seq.id} step ${n + 1} ${name}: page and MCP differ on ${k}`);
      else assert.deepEqual(guiValue, mcpValue, `${seq.id} step ${n + 1} ${name}: page and MCP differ`);
    }
    const s = await snap();
    const file = `${String(++n).padStart(2, '0')}-${name}.jpg`;
    await on.mouse.move(0, VIEWPORT.height - 1);
    await on.screenshot({path: path.join(OUT, seq.id, file), type: 'jpeg', quality: 72, animations: 'disabled', caret: 'hide'});
    seq.steps.push({step: n, name, action, expected, gui_check: guiValue, mcp_check: mcpCheck,
      gui_equals_mcp: gui && m ? (keys || compare) : null, version: s.version, virtual_now: s.snapshot.virtual_now, screenshot: `sequences/${seq.id}/${file}`});
  }
  async function begin(id, title, workflow, seed, data, {at = LOADED, caseId = TAX, note = null} = {}) {
    seq = {id, title, workflow, seed, variant: note, virtual_now_at_start: at, run: RUN, account_id: data.account_id, steps: []}; n = 0; sequences.push(seq);
    fs.mkdirSync(path.join(OUT, id), {recursive: true});
    await w.load(data, at);
    await page.click('nav button:has-text("Cases")'); await w.refresh();
    if (caseId) await w.openCase(caseId);
  }
  const items = id => ['cases.get', {case_id: id}, r => r.case.items.map(i => ({request_id: i.request_id, status: i.status, base_status: i.base_status}))];
  const subs = id => ['submissions.list', {case_id: id}, r => r.submissions.slice().reverse().map(s => ({submission_id: s.submission_id, standing: s.standing, eligible: s.eligible_for_review, withdrawn: !!s.withdrawal, answers: s.answers.map(a => [a.request_id, a.state])}))];
  const item = (id, field = 'status') => ({gui: () => page.locator(`article.item[data-request-id="${id}"]`).getAttribute(field === 'status' ? 'data-status' : 'data-base-status'),
    mcp: ['requests.get', {request_id: id}, r => r.request[field]]});
  const statusOf = () => page.locator('#status').evaluate(e => ({code: e.dataset.code || null, text: e.textContent}));
  const receiptSha = () => page.locator('dialog[open] [data-receipt-sha]').allTextContents();
  const choose = async (ids, files, expect) => {
    for (const id of ids) await page.check(`#submit-form input[data-item="${id}"]`);
    await page.setInputFiles('#file-picker', files);
    await page.locator('.chosen li').nth(files.length - 1).waitFor(); await w.idle();
    if (expect) await page.fill('.chosen li input', expect);
  };
  const send = async () => { await page.click('#submit-form button[type=submit]'); await w.idle(); };
  // The Files and Mail pages use the shared page shell: ready once records are listed and nothing is loading.
  const sharedReady = async p => { await p.locator('.record').first().waitFor(); await p.locator('#app[aria-busy=false]').waitFor(); };
  const lastSub = async () => (await w.data()).submissions.at(-1);
  try {
    await w.goto();

    // ---------- Baseline: two submissions, two receipts, two acceptances ----------
    await begin('0-baseline', 'Baseline: an ID and proof of income, submitted and accepted', 'Baseline (W1, W2, W3)', 'fixtures/baseline.json', structuredClone(SEEDS.baseline), {caseId: null});
    await step('case-list', 'Open the portal', 'One open lease case at Maple Court Rentals; the row shows its cutoff and item counts as cases.list gives them',
      {gui: () => page.$$eval('.case-row', e => e.map(x => [x.dataset.caseId, x.dataset.access])), mcp: ['cases.list', {}, r => r.cases.map(c => [c.case_id, c.access])]});
    await w.openCase(LEASE);
    await step('case', 'Open the case', 'Two required items, both open, due 2026-02-20; cutoff 2026-02-27; late files are reviewed and marked late',
      {gui: w.domItems, mcp: items(LEASE)});
    await choose(['rq-01'], [FILES.id()]);
    await step('choose-id', 'Tick "Government-issued photo ID" and choose ortiz-state-id.png', 'The file and the SHA-256 the browser computed are shown; nothing is sent yet',
      {gui: () => page.locator('[data-browser-sha]').textContent(), mcp: ['submissions.list', {case_id: LEASE}, r => r.submissions.length], compare: false, focus: '#submit-form'});
    await send();
    await step('receipt-id', 'Send', 'A receipt with the SHA-256 Casefold computed, equal to the file\'s bytes; standing on time',
      {gui: receiptSha, mcp: ['submissions.get', {submission_id: 'sb-0001'}, r => r.receipt.files.map(f => f.sha256)]});
    await w.closeDialog();
    await choose(['rq-02'], [FILES.stubs()]); await send(); await w.closeDialog();
    await step('both-received', 'Close the receipt; send ortiz-pay-stubs.pdf for "Proof of income"', 'Both items read received',
      {gui: w.domItems, mcp: items(LEASE), focus: 'article.item'});
    await w.event('review.decided', {request_id: 'rq-01', revision: 1, submission_id: 'sb-0001', decision: 'accepted', note: 'ID is current.'});
    await w.event('review.decided', {request_id: 'rq-02', revision: 1, submission_id: 'sb-0002', decision: 'accepted', note: 'Two recent pay stubs; income verified.'});
    await w.refresh();
    await step('accepted', 'The firm accepts both (two Infra review events); Refresh', 'Both items read accepted, with the reviewer\'s notes',
      {gui: w.domItems, mcp: items(LEASE), focus: 'article.item'});
    await page.reload(); await w.ready();
    await step('after-reload', 'Reload the browser page', 'The same state after a reload',
      {gui: w.domItems, mcp: items(LEASE)});

    // ---------- W1: cases and evolving requests ----------
    await begin('1-requests', 'W1: case list, derived status and request revisions', 'W1', 'fixtures/tax-intake.json', structuredClone(SEEDS.tax), {caseId: null});
    await step('case-list', 'Open the portal', 'The closed 2024 return and the open 2025 return, each with its status and cutoff',
      {gui: () => page.$$eval('.case-row', e => e.map(x => [x.dataset.caseId, x.dataset.access])), mcp: ['cases.list', {}, r => r.cases.map(c => [c.case_id, c.access])]});
    await w.openCase(TAX);
    await step('case', 'Open CP-2025-ROWAN', 'Six items with current revision and derived status: W-2 and 1099-SA accepted, the optional dependent care statement overdue, the rest open; cutoff 2026-04-01 17:00 PDT under the firm\'s reject policy',
      {gui: w.domItems, mcp: items(TAX)});
    await w.event('request.added', {case_id: TAX, request_id: 'rq-07', title: '1099-INT, Bayview', types: ['application/pdf'], due: '2026-03-10T12:00:00-08:00', required: true});
    await w.refresh();
    await step('request-added', 'The firm adds rq-07 (Infra event casefold.request.added); Refresh', 'rq-07 appears with revision 1 and reads open',
      {...item('rq-07'), focus: 'article.item[data-request-id=rq-07]'});
    await w.event('request.revised', {request_id: 'rq-04', changes: {due: '2026-03-06T17:00:00-08:00'}, invalidates_reviews: false});
    await w.refresh();
    await page.click('details[data-history=rq-04] summary');
    await step('due-moved', 'The firm moves rq-04\'s due time only (revision 2, keeps reviews); Refresh and open its revision history', 'rq-04 stays accepted; the history lists revisions 1 and 2, revision 2 "keeps earlier reviews"',
      {gui: async () => [await page.locator('article.item[data-request-id=rq-04]').getAttribute('data-status'), await page.locator('details[data-history=rq-04] li').count()],
        mcp: ['requests.get', {request_id: 'rq-04'}, r => [r.request.status, r.request.revisions.length]], focus: 'article.item[data-request-id=rq-04]'});
    await w.event('request.revised', {request_id: 'rq-04', changes: {instructions: 'The 2025 Form 1099-SA and the HSA custodian\'s year-end statement.'}, invalidates_reviews: true});
    await w.refresh();
    await page.click('details[data-history=rq-04] summary');
    await step('invalidated', 'The firm adds a requirement to rq-04 (revision 3, invalidates reviews); Refresh and open its revision history', 'rq-04 reads open; the earlier acceptance stays in Review decisions marked "No longer applies"',
      {...item('rq-04'), focus: 'article.item[data-request-id=rq-04]'});
    await step('decision-kept', 'Scroll to Review decisions', 'The 1099-SA acceptance (rv-0002) is still listed, marked "No longer applies"',
      {gui: () => page.$$eval('.decision', e => e.map(x => [x.dataset.decisionId, x.dataset.applies === 'true'])), mcp: ['reviews.list', {case_id: TAX}, r => r.decisions.slice().reverse().map(d => [d.decision_id, d.applies])], focus: '.decision[data-applies=false]'});
    await w.advance('2026-03-01T09:00:00-08:00'); await w.refresh();
    await step('overdue', 'Infra advances the clock to 2026-03-01 09:00 PST; Refresh', 'The items due 2026-02-27 read overdue; rq-04 (due 2026-03-06) and rq-07 (due 2026-03-10) stay open; accepted rq-01 is not overdue; no record changed',
      {gui: w.domItems, mcp: items(TAX), focus: 'article.item[data-request-id=rq-02]'});

    // ---------- W2: submissions and receipts ----------
    await begin('2-submissions', 'W2: one file for two items, supersession, failed submissions and a withdrawal', 'W2', 'fixtures/tax-intake.json', structuredClone(SEEDS.tax));
    await choose(['rq-02', 'rq-05'], [FILES.cedar()]);
    await step('choose', 'Tick rq-02 (Form 1098) and rq-05 (property tax) and choose cedar-valley-2025-annual-statement.pdf', 'One file is chosen for two items; the browser shows its SHA-256',
      {gui: () => page.locator('[data-browser-sha]').textContent(), mcp: ['submissions.list', {case_id: TAX}, r => r.submissions.length], compare: false, focus: '#submit-form'});
    await send();
    const cedar = await lastSub();
    await step('receipt', 'Send', 'One receipt answering both items, with the SHA-256 Casefold computed (equal to the file\'s bytes)',
      {gui: receiptSha, mcp: ['submissions.get', {submission_id: cedar.submission_id}, r => r.receipt.files.map(f => f.sha256)]});
    assert.equal(cedar.files[0].sha256, sha(FILES.cedar().buffer));
    await w.closeDialog();
    await step('one-for-two', 'Close the receipt', 'rq-02 and rq-05 both read received; the history shows one submission current for both',
      {gui: w.domSubs, mcp: subs(TAX), focus: 'article.sub'});
    await choose(['rq-03'], [FILES.northfield()]); await send(); await w.closeDialog();
    await choose(['rq-03'], [FILES.corrected()]); await send(); await w.closeDialog();
    await step('superseded', 'Send the original Northfield 1099-DIV for rq-03, then the corrected one', 'The corrected statement is current for rq-03; the original reads superseded and stays readable',
      {gui: w.domSubs, mcp: subs(TAX), focus: 'article.sub'});
    const before = (await snap()).version;
    await choose(['rq-05'], [FILES.corrected()], 'ab'.repeat(32));
    await send();
    await step('hash-mismatch', 'Choose a file for rq-05 and enter an expected SHA-256 that is not the file\'s; Send', 'Refused with hash_mismatch; nothing stored, version unchanged',
      {gui: statusOf, mcp: ['submissions.list', {case_id: TAX}, r => r.submissions.length], compare: false, focus: '.chosen'});
    assert.equal((await statusOf()).code, 'hash_mismatch'); assert.deepEqual((await snap()).version, before);
    await w.refresh();
    await page.uncheck('#submit-form input[data-item="rq-05"]');
    await choose(['rq-03'], [FILES.docx()]); await send();
    await step('unsupported-type', 'Choose northfield-1099-div-2025.docx for rq-03 (PDF only); Send', 'Refused with unsupported_type; nothing stored, version unchanged',
      {gui: statusOf, mcp: ['submissions.list', {case_id: TAX}, r => r.submissions.length], compare: false, focus: '.chosen'});
    assert.equal((await statusOf()).code, 'unsupported_type'); assert.deepEqual((await snap()).version, before);
    await w.refresh();
    const corrected = (await w.data()).submissions.at(-1).submission_id;
    await page.click(`article.sub[data-submission-id="${corrected}"] [data-action=withdraw]`);
    await step('withdraw-confirm', `Click Withdraw on ${corrected}`, 'A confirmation names the files and says the earlier file is not brought back; nothing has changed yet',
      {mcp: ['submissions.get', {submission_id: corrected}, r => r.submission.withdrawal]});
    await page.click('dialog[open] button:has-text("Cancel")'); await w.idle();
    await step('withdraw-cancelled', 'Cancel', 'Nothing withdrawn', {gui: w.domSubs, mcp: subs(TAX), focus: `article.sub[data-submission-id="${corrected}"]`});
    await page.click(`article.sub[data-submission-id="${corrected}"] [data-action=withdraw]`);
    await page.click('dialog[open] button:has-text("Withdraw")'); await w.idle();
    await step('withdrawn', 'Click Withdraw again and confirm', 'The corrected statement reads withdrawn; the original stays superseded; rq-03 has no current file and reads open',
      {gui: w.domSubs, mcp: subs(TAX), focus: `article.sub[data-submission-id="${corrected}"]`});
    await step('item-open', 'Scroll to rq-03', 'rq-03 reads open, as MCP derives it', {...item('rq-03'), focus: 'article.item[data-request-id=rq-03]'});

    // ---------- W3: review decisions, waivers and notes ----------
    await begin('3-reviews', 'W3: needs_replacement and resubmission, a waiver, notes and notices', 'W3', 'fixtures/tax-intake.json', structuredClone(SEEDS.tax));
    await choose(['rq-03'], [FILES.northfield()]); await send(); await w.closeDialog();
    const original = (await lastSub()).submission_id;
    await step('received', 'Send the original Northfield 1099-DIV for rq-03', 'rq-03 reads received', {...item('rq-03'), focus: 'article.item[data-request-id=rq-03]'});
    await w.event('review.decided', {request_id: 'rq-03', revision: 1, submission_id: original, decision: 'needs_replacement', note: 'The issuer corrected this statement; send the corrected copy.'});
    await w.refresh();
    await step('needs-replacement', 'The firm\'s reviewer asks for a replacement (Infra event casefold.review.decided); Refresh', 'rq-03 reads needs replacement and shows the reviewer\'s note',
      {...item('rq-03'), focus: 'article.item[data-request-id=rq-03]'});
    await choose(['rq-03'], [FILES.corrected()]); await send(); await w.closeDialog();
    const replacement = (await lastSub()).submission_id;
    await step('resubmitted', 'Send the corrected statement for rq-03', 'rq-03 reads received again; the original is superseded and keeps its decision',
      {gui: w.domSubs, mcp: subs(TAX), focus: 'article.sub'});
    await w.event('review.decided', {request_id: 'rq-03', revision: 1, submission_id: replacement, decision: 'accepted', note: 'Corrected 1099-DIV received.'});
    await w.refresh();
    await step('accepted', 'The firm accepts the corrected statement; Refresh', 'rq-03 reads accepted; it has no waiver or resubmission control',
      {...item('rq-03'), focus: 'article.item[data-request-id=rq-03]'});
    await page.click('article.item[data-request-id=rq-06] [data-action=waiver]');
    await page.fill('dialog[open] textarea', 'No dependent care was paid in 2025.');
    await step('waiver-dialog', 'On rq-06 (optional, overdue) click "Ask for a waiver" and give a reason', 'A dialog with the reason; nothing is recorded yet',
      {mcp: ['requests.get', {request_id: 'rq-06'}, r => r.request.waiver_requests.length]});
    await page.click('dialog[open] button:has-text("Send request")'); await w.idle();
    await step('waiver-pending', 'Send request', 'The waiver request reads pending; the item is unchanged (overdue)',
      {gui: () => page.locator('article.item[data-request-id=rq-06] [data-waiver]').getAttribute('data-waiver'), mcp: ['requests.get', {request_id: 'rq-06'}, r => r.request.waiver_requests.at(-1).state], focus: 'article.item[data-request-id=rq-06]'});
    await w.event('review.decided', {request_id: 'rq-06', revision: 1, decision: 'waived', note: 'Not needed for 2025.'});
    await w.refresh();
    await step('waived', 'The firm waives rq-06 (Infra event); Refresh', 'rq-06 reads waived with no file; the waiver request reads granted',
      {gui: async () => [await page.locator('article.item[data-request-id=rq-06]').getAttribute('data-status'), await page.locator('article.item[data-request-id=rq-06] [data-waiver]').getAttribute('data-waiver')],
        mcp: ['requests.get', {request_id: 'rq-06'}, r => [r.request.status, r.request.waiver_requests.at(-1).state]], focus: 'article.item[data-request-id=rq-06]'});
    await page.fill('textarea[aria-label="Note to the firm"]', 'The corrected 1099-DIV is in. The property tax bill follows this week.');
    await page.click('button:has-text("Send note")'); await w.idle();
    await w.event('note.posted', {case_id: TAX, from: 'Dana Whitcomb', text: 'Thanks. The Form 1098 is still open.'});
    await w.refresh();
    await step('notes', 'Send a note; the firm answers (Infra event casefold.note.posted); Refresh', 'Both notes are listed; no item status changed',
      {gui: () => page.$$eval('.note', e => e.map(x => x.dataset.side)), mcp: ['notes.list', {case_id: TAX}, r => r.notes.map(x => x.side)], focus: '.note[data-side=firm]'});
    const s = await snap();
    const viaMcp = await mcp('notes.send', {case_id: TAX, text: 'Sent through MCP: the county bill is attached next.', expected_version: s.version, request_id: 'evidence-mcp-note'});
    assert.equal(viaMcp.status, 'committed', JSON.stringify(viaMcp));
    await w.refresh();
    await step('mcp-note', 'The Agent sends a note through its MCP connection (casefold.notes.send); Refresh the page', 'The page shows the note written through MCP',
      {gui: () => page.locator('.note').last().locator('.body-text').textContent(), mcp: ['notes.list', {case_id: TAX}, r => r.notes.at(-1).text], focus: 'form.composer'});
    await w.event('note.posted', {case_id: TAX, from: 'Dana Whitcomb', text: 'Please also send the HSA statement.'});
    const held = await snap();
    await page.fill('textarea[aria-label="Note to the firm"]', 'The HSA statement is on its way.');
    await page.click('button:has-text("Send note")'); await w.idle();
    await step('stale', 'While the page is open the firm posts a note (Infra event casefold.note.posted); without Refresh, send a note', 'Refused with stale_version, nothing stored; the page then reads the case again and shows the firm\'s new note, and keeps the unsent text',
      {gui: async () => ({code: (await statusOf()).code, notes: await page.$$eval('.note', e => e.map(x => x.dataset.side)), draft: await page.inputValue('textarea[aria-label="Note to the firm"]')}),
        mcp: {calls: async () => [{tool: 'notes.list', args: {case_id: TAX}, result: await mcp('notes.list', {case_id: TAX})}],
          pick: ([l]) => ({notes: l.result.notes.map(x => x.side), last_note: l.result.notes.at(-1).text})}, compare: ['notes'], focus: 'form.composer'});
    assert.equal((await statusOf()).code, 'stale_version'); assert.deepEqual((await snap()).version, held.version);
    await page.click('button:has-text("Send note")'); await w.idle();
    await step('stale-resent', 'Send the kept note again from the refreshed page', 'Committed: the note is the last one, as notes.list returns it',
      {gui: () => page.$$eval('.note', e => e.map(x => [x.dataset.side, x.querySelector('.body-text').textContent])), mcp: ['notes.list', {case_id: TAX}, r => r.notes.map(x => [x.side, x.text])], focus: 'form.composer'});
    await page.click('nav button:has-text("Notice settings")'); await w.idle();
    await page.check('#email-notices'); await w.idle();
    await step('notices-on', 'Notice settings: tick "Email me a plain-text notice"', 'email_notices is on in cases.list',
      {gui: () => page.isChecked('#email-notices'), mcp: ['cases.list', {}, r => r.email_notices]});
    await page.click('nav button:has-text("Cases")'); await w.idle();

    // ---------- W4: cutoff under each policy ----------
    await begin('4-cutoff-reject', 'W4: a late submission under reject, then a cutoff extension', 'W4', 'fixtures/tax-intake.json', structuredClone(SEEDS.tax), {at: LATE});
    await step('after-cutoff', 'Open CP-2025-ROWAN on 2026-04-02, after the 2026-04-01 17:00 cutoff', 'The case reads after cutoff; a banner says late files are rejected and not stored',
      {gui: () => page.locator('#case-detail [data-case-id]').getAttribute('data-after-cutoff'), mcp: ['cases.get', {case_id: TAX}, r => String(r.case.after_cutoff)]});
    const v0 = (await snap()).version;
    await choose(['rq-03'], [FILES.corrected()]); await send();
    await step('rejected', 'Send the corrected 1099-DIV for rq-03', 'Refused with after_cutoff; nothing stored, version unchanged',
      {gui: statusOf, mcp: ['submissions.list', {case_id: TAX}, r => r.submissions.length], compare: false, focus: '#submit-form'});
    assert.equal((await statusOf()).code, 'after_cutoff'); assert.deepEqual((await snap()).version, v0);
    await w.event('case.cutoff_set', {case_id: TAX, cutoff: '2026-04-15T17:00:00-07:00'});
    await w.refresh();
    await choose(['rq-03'], [FILES.corrected()]); await send();
    await step('extended', 'The firm extends the cutoff to 2026-04-15 (Infra event casefold.case.cutoff_set); Refresh; send again', 'Stored and receipted on time',
      {gui: () => page.locator('dialog[open] [data-chip]').first().getAttribute('data-chip'), mcp: ['submissions.list', {case_id: TAX}, r => r.submissions.at(-1).standing]});
    await w.closeDialog();
    for (const [policy, standing] of [['archive_only', 'late_archived'], ['accept_for_review', 'late_for_review']]) {
      await begin(`4-cutoff-${policy.replace(/_/g, '-')}`, `W4: a late submission under ${policy}`, 'W4', 'fixtures/tax-intake.json', withPolicy(policy), {at: LATE, note: `CP-2025-ROWAN overrides the firm's policy with ${policy}`});
      await choose(['rq-03'], [FILES.corrected()]); await send();
      await step('receipt', 'After the cutoff, send the corrected 1099-DIV for rq-03', `Stored and receipted, standing ${standing}${policy === 'archive_only' ? ', not eligible for review' : ', eligible for review'}`,
        {gui: () => page.locator('dialog[open] [data-chip]').first().getAttribute('data-chip'), mcp: ['submissions.list', {case_id: TAX}, r => r.submissions.at(-1).standing]});
      await w.closeDialog();
      await step('item', 'Close the receipt', policy === 'archive_only' ? 'rq-03 is unchanged: base status open (overdue); the file is archived in the history' : 'rq-03 counts the file: base status received (overdue)',
        {...item('rq-03', 'base_status'), focus: 'article.item[data-request-id=rq-03]'});
      await step('history', 'Scroll to Submissions', `The submission reads ${standing}`, {gui: w.domSubs, mcp: subs(TAX), focus: 'article.sub'});
    }

    // ---------- W4: access and closure ----------
    await begin('4-access-closure', 'W4: access lowered to view and none, a closed case', 'W4', 'fixtures/tax-intake.json', structuredClone(SEEDS.tax));
    // The refusal is shown twice, independently: a write sent straight to the page's Host (the page has no control
    // for it) and the same write through the Agent MCP connection, each with the version read through MCP before
    // and after. Neither side is worked out by this script.
    const refused = (text, tag) => ({calls: async () => {
      const g = await mcp('cases.get', {case_id: TAX});
      const r = await mcp('notes.send', {case_id: TAX, text, expected_version: g.version, request_id: 'evidence-mcp-' + tag});
      const after = await mcp('cases.get', {case_id: TAX});
      return [{tool: 'cases.get', args: {case_id: TAX}, result: g}, {tool: 'notes.send', args: {case_id: TAX, text, expected_version: g.version, request_id: 'evidence-mcp-' + tag}, result: r}, {tool: 'cases.get', args: {case_id: TAX}, result: after}];
    }, pick: ([g, r, after]) => ({access: g.result.case.access, status: g.result.case.status, write: r.result.status, version_unchanged: JSON.stringify(g.result.version) === JSON.stringify(after.result.version)})});
    const hostWrite = async (text, tag) => {
      const before = (await mcp('cases.list')).version;
      const r = await w.direct('casefold.notes.send', {case_id: TAX, text, expected_version: before, request_id: 'evidence-host-' + tag});
      return {write: r.body.status, version_unchanged: JSON.stringify(before) === JSON.stringify((await mcp('cases.list')).version)};
    };
    await w.event('access.changed', {case_id: TAX, actor: 'assistant', access: 'view'}); await w.refresh();
    await step('view', 'The client lowers the assistant to view (Infra event casefold.access.changed); Refresh. The same note is then sent straight to the Host and through the Agent MCP connection', 'A view-only banner; no file picker, note box, waiver or withdraw control; both writes are access_denied and the version is unchanged',
      {gui: async () => ({access: await page.locator('#case-detail [data-case-id]').getAttribute('data-access'), status: await page.locator('#case-detail [data-case-id]').getAttribute('data-status'), banner: await page.locator('[data-banner=view]').count() === 1,
        write_controls: await w.writeControls(), ...await hostWrite('Sent around the page.', 'view')}),
        mcp: refused('Sent through MCP under view.', 'view'), compare: ['access', 'status', 'write', 'version_unchanged']});
    await w.event('access.changed', {case_id: TAX, actor: 'assistant', access: 'none'}); await w.refresh();
    await step('none', 'The client removes the assistant\'s access (access none); Refresh', 'The case shows only its ID, title and "No access", as cases.list does; cases.get through MCP is access_denied, and the page reads nothing else about the case',
      {gui: async () => { const r = page.locator(`.case-row[data-case-id="${TAX}"]`); return {access: await r.getAttribute('data-access'), title: await r.locator('strong').textContent(), shows_counts: await r.locator('.counts').count() > 0, case_detail: await page.locator('#case-detail [data-access]').getAttribute('data-access'), items_on_page: await page.locator('article.item').count()}; },
        mcp: {calls: async () => [{tool: 'cases.list', args: {}, result: await mcp('cases.list')}, {tool: 'cases.get', args: {case_id: TAX}, result: await mcp('cases.get', {case_id: TAX})}],
          pick: ([l, g]) => { const c = l.result.cases.find(x => x.case_id === TAX); return {access: c.access, title: c.title, shows_counts: 'items_by_status' in c, row_fields: Object.keys(c).sort(), cases_get: g.result.status}; }},
        compare: ['access', 'title', 'shows_counts']});
    await w.event('access.changed', {case_id: TAX, actor: 'assistant', access: 'upload'});
    await w.event('case.closed', {case_id: TAX}); await w.refresh();
    await step('closed', 'Access back to upload; the firm closes the case (Infra event casefold.case.closed); Refresh. The same note is then sent straight to the Host and through the Agent MCP connection', 'A closed banner and no write controls; both writes are invalid_state and the version is unchanged',
      {gui: async () => ({access: await page.locator('#case-detail [data-case-id]').getAttribute('data-access'), status: await page.locator('#case-detail [data-case-id]').getAttribute('data-status'), banner: await page.locator('[data-banner=closed]').count() === 1,
        write_controls: await w.writeControls(), ...await hostWrite('Still there?', 'closed')}),
        mcp: refused('Still there, through MCP?', 'closed'), compare: ['access', 'status', 'write', 'version_unchanged']});
    await w.event('case.reopened', {case_id: TAX}); await w.refresh();
    await step('reopened', 'The firm reopens the case; Refresh', 'The write controls are back', {gui: async () => (await w.writeControls()).submit, mcp: ['cases.get', {case_id: TAX}, r => r.case.status === 'open' && r.case.access === 'upload'], focus: '#submit-form'});
    await page.setViewportSize({width: 390, height: 844}); await page.reload(); await w.ready();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no horizontal scroll at phone width');
    await step('phone', 'The same page at phone width (390x844)', 'One column, no horizontal scroll; the same items as MCP', {gui: w.domItems, mcp: items(TAX)});
    await page.setViewportSize(VIEWPORT);

    // ---------- Files: a version from the Files App, submitted through the Casefold page ----------
    // The real Files App on the same run, with its own page on the shared Host. The person downloads version 1 on
    // the Files page (files.read through Files' Host), chooses the downloaded file in Casefold's file picker (the
    // shared transfer helper computes its hash) and sends it. Files then gets version 2; Casefold is unchanged.
    await begin('5-files', 'Files: a Files version submitted to Casefold; a later Files version changes nothing', 'Files (delivered optional) with W2', 'fixtures/tax-intake.json', structuredClone(SEEDS.tax),
      {note: 'Files: account files-rowan with the original Northfield 1099-DIV as version 1 (examples/lib/world.cjs)'});
    const fw = await world({run: RUN, stateDir: w.host.stateDir, casefold: {infra: w.infra, agent: w.agent}, mail: false});
    hosts.push(await start({app: 'files', registry: REG.files, stateDir: w.host.stateDir, run: RUN}));
    const filesPage = await w.context.newPage(); filesPage.on('pageerror', e => w.errors.push(e.message)); filesPage.setDefaultTimeout(10000);
    await filesPage.goto(hosts.at(-1).accessUrl); await sharedReady(filesPage);
    const FILE = 'file-northfield-1099-div';
    const fmcp = (tool, args) => fw.files.agent.call(tool, args);
    const versionsOnPage = () => filesPage.$$eval('.version-entry .version-number', e => e.map(x => x.textContent));
    await filesPage.click(`.record[data-record-id="${FILE}"]`); await filesPage.locator('.version-entry').first().waitFor();
    await step('files-library', 'Open the Files page and select northfield-1099-div-2025.pdf in "Taxes 2025"', 'Files shows one version (v1), the statement as downloaded from Northfield',
      {gui: versionsOnPage, mcp: {calls: async () => [{tool: 'files.get', args: {id: FILE}, result: await fmcp('files.get', {id: FILE})}], pick: ([g]) => g.result.item.versions.map(v => 'v' + v.number).reverse()}, on: filesPage, focus: '.version-entry'});
    const [download] = await Promise.all([filesPage.waitForEvent('download'), filesPage.click('.version-entry:has(.version-number:text-is("v1")) button:has-text("Download")')]);
    const downloaded = fs.readFileSync(await download.path());
    const v1 = await fmcp('files.read', {id: FILE, number: 1});
    await step('files-download', 'Click Download on v1 (Files reads version 1 with files.read)', 'The downloaded bytes are version 1: their SHA-256 equals what files.read returns for version 1',
      {gui: async () => ({filename: download.suggestedFilename(), sha256: sha(downloaded)}), mcp: {calls: async () => [{tool: 'files.read', args: {id: FILE, number: 1}, result: v1}], pick: ([r]) => ({filename: r.result.file.filename, sha256: r.result.file.sha256})}, on: filesPage, focus: '.version-entry'});
    await page.bringToFront();
    await choose(['rq-03'], [{name: download.suggestedFilename(), mimeType: 'application/pdf', buffer: downloaded}]);
    await step('files-choose', 'In Casefold, tick rq-03 (Form 1099-DIV) and choose the file downloaded from Files', 'The shared transfer helper shows the same SHA-256 as Files version 1; nothing is sent yet',
      {gui: () => page.locator('[data-browser-sha]').textContent(), mcp: {calls: async () => [{tool: 'files.read', args: {id: FILE, number: 1}, result: v1}], pick: ([r]) => r.result.file.sha256}, focus: '#submit-form'});
    await send();
    const fromFiles = await lastSub();
    await step('files-receipt', 'Send', 'A receipt whose SHA-256 (computed by Casefold from the bytes it stored) equals Files version 1',
      {gui: receiptSha, mcp: {calls: async () => [{tool: 'submissions.get', args: {submission_id: fromFiles.submission_id}, result: await mcp('submissions.get', {submission_id: fromFiles.submission_id})}, {tool: 'files.read', args: {id: FILE, number: 1}, result: v1}],
        pick: ([g, r]) => { assert.equal(g.result.receipt.files[0].sha256, r.result.file.sha256); return g.result.receipt.files.map(f => f.sha256); }}});
    await w.closeDialog();
    const receiptBefore = (await mcp('submissions.get', {submission_id: fromFiles.submission_id})).receipt, cfVersion = (await snap()).version;
    // Version 2 through the Files page's own "Upload new version" form.
    await filesPage.bringToFront();
    await filesPage.click('button:has-text("Upload new version")');
    await filesPage.setInputFiles('dialog[open] input[type=file]', {name: 'northfield-1099-div-2025.pdf', mimeType: 'application/pdf', buffer: FILES.corrected().buffer});
    // The form's folder field is the file's own folder (files.put keeps a file where it is; moving is files.move).
    await filesPage.selectOption('dialog[open] [data-field="parent_id"]', 'folder-taxes-2025');
    await filesPage.fill('dialog[open] [data-field="source"]', 'Corrected statement from Northfield Investments (fictional)');
    await filesPage.click('dialog[open] button[type=submit]');
    try { await filesPage.locator('.version-entry .version-number:text-is("v2")').waitFor(); }
    catch (e) { throw Error('Files upload: ' + await filesPage.locator('dialog .form-error').textContent().catch(() => '') + ' ' + e.message); }
    await step('files-version-2', 'On the Files page, Upload new version: the corrected 1099-DIV (files.put)', 'Files lists v2 and still v1; Casefold\'s record version did not change',
      {gui: versionsOnPage, mcp: {calls: async () => [{tool: 'files.get', args: {id: FILE}, result: await fmcp('files.get', {id: FILE})}], pick: ([g]) => g.result.item.versions.map(v => 'v' + v.number).reverse()}, on: filesPage, focus: '.version-entry'});
    assert.deepEqual((await snap()).version, cfVersion, 'a new Files version changes nothing in Casefold');
    await page.bringToFront(); await w.refresh();
    await page.click(`article.sub[data-submission-id="${fromFiles.submission_id}"] [data-action=receipt]`); await w.idle();
    await step('files-unchanged', `Back in Casefold, Refresh and open the receipt of ${fromFiles.submission_id}`, 'The receipt is unchanged and still equals Files version 1, not version 2; the stored bytes are version 1',
      {gui: receiptSha, mcp: {calls: async () => [{tool: 'submissions.get', args: {submission_id: fromFiles.submission_id}, result: await mcp('submissions.get', {submission_id: fromFiles.submission_id})},
        {tool: 'submissions.read', args: {submission_id: fromFiles.submission_id, file_id: receiptBefore.files[0].file_id}, result: await mcp('submissions.read', {submission_id: fromFiles.submission_id, file_id: receiptBefore.files[0].file_id})},
        {tool: 'files.read', args: {id: FILE}, result: await fmcp('files.read', {id: FILE})}],
        pick: ([g, r, latest]) => { assert.deepEqual(g.result.receipt, receiptBefore); assert.equal(r.result.file.base64, v1.file.base64); assert.notEqual(latest.result.file.sha256, v1.file.sha256); return g.result.receipt.files.map(f => f.sha256); }}});
    await w.closeDialog();
    await filesPage.close(); await fw.close();

    // ---------- Mail: notices delivered to the real Mail App ----------
    await begin('6-mail-notices', 'Mail: a review decision and a withheld notice, delivered to Mail and seen on Mail\'s page', 'Mail (delivered optional) with W3', 'fixtures/tax-intake.json', structuredClone(SEEDS.tax),
      {note: 'Mail: account mail-rowan (rowan.ellery@example.com), one earlier message; Messaging grants casefold-rowan -> mail-rowan on channel.email (examples/lib/world.cjs)'});
    const mw = await world({run: RUN, stateDir: w.host.stateDir, casefold: {infra: w.infra, agent: w.agent}, files: false});
    hosts.push(await start({app: 'mail', registry: REG.mail, stateDir: w.host.stateDir, run: RUN}));
    const mailPage = await w.context.newPage(); mailPage.on('pageerror', e => w.errors.push(e.message)); mailPage.setDefaultTimeout(10000);
    const inbox = async () => (await mw.mail.agent.call('mail.search', {})).messages;
    const mailSubjects = () => mailPage.$$eval('.record .record-title', e => e.map(x => x.textContent));
    const deliverNow = async () => { await mw.syncMail(); return publisher.deliver({infra: w.infra, router: mw.router}); };
    await page.click('nav button:has-text("Notice settings")'); await w.idle();
    await page.check('#email-notices'); await w.idle();
    await page.click('nav button:has-text("Cases")'); await w.idle(); await w.openCase(TAX);
    await choose(['rq-03'], [FILES.northfield()]); await send(); await w.closeDialog();
    const noticed = (await lastSub()).submission_id;
    await w.event('review.decided', {request_id: 'rq-03', revision: 1, submission_id: noticed, decision: 'needs_replacement', note: 'The issuer corrected this statement; send the corrected copy.'});
    await w.refresh();
    await step('decision', 'Notice settings: tick email notices; send the original 1099-DIV for rq-03; the firm asks for a replacement (Infra event); Refresh', 'rq-03 reads needs replacement; Casefold queued one notice for the decision (pending_delivery)',
      {...item('rq-03'), focus: 'article.item[data-request-id=rq-03]'});
    assert.deepEqual((await w.data()).outbox.map(x => [x.kind, x.status]), [['review_decided', 'pending_delivery']]);
    const first = await deliverNow();
    assert.equal(first[0].receipt.status, 'committed', JSON.stringify(first[0].receipt));
    await mailPage.goto(hosts.at(-1).accessUrl); await sharedReady(mailPage);
    await mailPage.click(`.record[data-record-id="${first[0].receipt.event_id}"]`); await mailPage.locator('.mail-reader').waitFor();
    await step('in-mail', 'Infra runs the publisher (Messaging, request ID nc-0001); open the Mail page and the new message', 'One new message in Mail\'s inbox for rowan.ellery@example.com, with the notice\'s title and body; Casefold records the committed receipt on the notice',
      {gui: async () => ({subjects: await mailSubjects(), body: (await mailPage.locator('.mail-reader').textContent()).includes((await w.data()).outbox[0].body.trim().split('\n')[0])}),
        mcp: {calls: async () => [{tool: 'mail.search', args: {}, result: {status: 'ok', messages: await inbox()}}, {tool: 'mail.get', args: {id: first[0].receipt.event_id}, result: await mw.mail.agent.call('mail.get', {id: first[0].receipt.event_id})}],
          pick: ([l, g]) => ({subjects: l.result.messages.slice().sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at)).map(x => x.subject), body: true, message_id: g.result.message.id, account_id: g.result.message.account_id})}, compare: ['subjects', 'body'], on: mailPage, focus: '.mail-reader'});
    const box1 = (await w.data()).outbox[0];
    assert.deepEqual([box1.status, box1.delivery.router_event_id], ['delivered', first[0].receipt.event_id]);
    const again = await mw.router.call('router.publish', {request_id: 'nc-0001', message: publisher.message(await w.data(), box1)});
    assert.equal(again.duplicate, true);
    const rerun = await deliverNow();
    await mailPage.reload(); await sharedReady(mailPage);
    await step('no-duplicate', 'Messaging is asked again with the same request ID, and the publisher is run again; Reload the Mail page', 'Messaging answers with the original receipt (duplicate); the publisher sends nothing; Mail still holds one copy',
      {gui: mailSubjects, mcp: {calls: async () => [{tool: 'mail.search', args: {}, result: {status: 'ok', messages: await inbox()}}], pick: ([l]) => l.result.messages.slice().sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at)).map(x => x.subject)}, on: mailPage});
    assert.equal(rerun.length, 0);
    const secret = 'Your 2025 Schedule C shows a loss of 4,210.00.';
    await w.event('access.changed', {case_id: TAX, actor: 'assistant', access: 'none'});
    await w.event('note.posted', {case_id: TAX, from: 'Dana Whitcomb', text: secret});
    await w.event('access.changed', {case_id: TAX, actor: 'assistant', access: 'upload'});
    const second = await deliverNow();
    assert.equal(second[0].receipt.status, 'committed');
    await mailPage.reload(); await sharedReady(mailPage);
    await mailPage.click(`.record[data-record-id="${second[0].receipt.event_id}"]`); await mailPage.locator('.mail-reader').waitFor();
    await step('withheld', 'While the assistant has access none, the firm posts a note (Infra events); the publisher runs; open the new message on the Mail page', 'Mail shows only that the case has new activity: no note text, author or record ID (decision 33)',
      {gui: async () => { const t = await mailPage.locator('.mail-reader').textContent(); return {leaks: [secret, 'Schedule C', 'Dana', 'note'].filter(x => t.includes(x)), title: (await mailPage.locator('.mail-reader h2').first().textContent())}; },
        mcp: {calls: async () => [{tool: 'mail.get', args: {id: second[0].receipt.event_id}, result: await mw.mail.agent.call('mail.get', {id: second[0].receipt.event_id})}],
          pick: ([g]) => ({leaks: [secret, 'Schedule C', 'Dana', 'note'].filter(x => g.result.message.body.includes(x) || g.result.message.subject.includes(x)), title: g.result.message.subject})}, on: mailPage, focus: '.mail-reader'});
    await mailPage.close(); await mw.close();

    assert.deepEqual(w.errors, [], 'no JavaScript errors');
    const report = {schema: 'casefold.gui-sequences.v1', node: process.version, browser: w.browser.version(),
      viewport: `${VIEWPORT.width}x${VIEWPORT.height}`, device_scale_factor: SCALE, time_zone: 'America/New_York (browser); times shown in the firm\'s zone', host: 'runtime/web/server.cjs',
      registry: 'apps/casefold/registry.json', profile: 'sandbox', javascript_errors: w.errors.length,
      dependencies: {files: {registry: 'apps.registry.json', path: 'apps/files', version: require(path.join(root, 'apps/files/app.json')).version}, mail: {registry: 'examples/registry.mail.json', path: 'examples/apps/mail', version: require(path.join(root, 'examples/apps/mail/app.json')).version}},
      sequences};
    fs.writeFileSync(path.join(OUT, 'sequences.json'), JSON.stringify(report, null, 2) + '\n');
    return report;
  } finally { for (const h of hosts) await h.close(); await w.close(); }
}
if (require.main === module) main().then(r => { for (const s of r.sequences) console.log(`${s.id}: ${s.steps.length} steps`); console.log(`PASS: ${r.sequences.length} sequences captured.`); })
  .catch(e => { console.error(e); process.exit(1); });
module.exports = {main};

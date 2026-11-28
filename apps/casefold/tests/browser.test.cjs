'use strict';
// Browser acceptance for Casefold's Web page through the shared Web Host (Chromium and Playwright; from a
// full checkout run `npm ci` and `npx playwright install chromium` first). From the repository root:
//   node apps/casefold/tests/browser.test.cjs        (or `npm run browser` in apps/casefold)
// Real clicks, keys, file choices and form entry. After each step the same state is read through a separate Agent
// MCP connection (what an agent would see) and, for versions and stored bytes, through Infra. Also: the Host's
// boundary for this App (access link, CSRF, origin, Host header, management tools, hidden files), every Agent tool
// exercised by the page itself, a lost response and its retry, a double click, a firm event during a refresh and
// during an open view, refused writes that must leave no control in a refused state, markup in every text field,
// the network traffic under access `none`, keyboard use and focus, and a task policy without some read tools.
// Screenshots and report.json go to .artifacts/web/casefold/ (PALE_WEB_REPORT_DIR overrides).
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const {root, open, SEEDS, FILES, POLICIES, withPolicy, sha} = require('./web.cjs');
const out = path.resolve(process.env.PALE_WEB_REPORT_DIR || path.join(root, '.artifacts/web/casefold'));
const TAX = 'CP-2025-ROWAN';
const TOOLS = require('../tools.json').map(t => t.name);

// One HTTP request to the Host with full control of the headers (Host and Origin included).
function raw(base, method, route, {headers = {}, body} = {}) {
  const u = new URL(route, base);
  return new Promise((resolve, reject) => {
    const req = http.request({host: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: {...(body !== undefined ? {'Content-Type': 'application/json'} : {}), ...headers}}, res => {
      const parts = []; res.on('data', c => parts.push(c));
      res.on('end', () => { const text = Buffer.concat(parts).toString('utf8'); let json = null; try { json = JSON.parse(text); } catch {} resolve({status: res.statusCode, headers: res.headers, text, json}); });
    });
    req.on('error', reject);
    if (body !== undefined) req.end(typeof body === 'string' ? body : JSON.stringify(body)); else req.end();
  });
}

async function main() {
  fs.mkdirSync(out, {recursive: true});
  const checks = [];
  const record = (name, condition = true) => { assert.ok(condition, name); checks.push(name); };
  const same = (name, a, b) => { assert.deepEqual(a, b, name); checks.push(name); };
  const w = await open({run: 'browser-casefold'});
  const {page, mcp, snap, data} = w;
  let step = 0;
  const shot = name => page.screenshot({path: path.join(out, `${String(++step).padStart(2, '0')}-${name}.png`), fullPage: true});
  const unchanged = async (name, before) => { const s = await snap(); same(name, [s.version, s.snapshot.resources.bundle.catalog.assets.length], [before.version, before.snapshot.resources.bundle.catalog.assets.length]); };
  const focusKey = () => page.evaluate(() => document.activeElement?.dataset?.focusKey || document.activeElement?.tagName);
  const sendNote = async text => { await page.fill('textarea[aria-label="Note to the firm"]', text); await page.click('button:has-text("Send note")'); await w.idle(); };
  try {
    await w.load(structuredClone(SEEDS.tax));

    // The Host boundary for this App, in the style of runtime/web/host.test.cjs (plan section 4).
    const base = w.host.url, origin = {Origin: base};
    const token = new URLSearchParams(w.host.accessUrl.split('#')[1]).get('access');
    same('Host: without the access link, /api/tools and /session are refused', [(await raw(base, 'GET', '/api/tools')).status, (await raw(base, 'GET', '/session')).status], [401, 401]);
    same('Host: a wrong access token is refused', (await raw(base, 'POST', '/session', {headers: origin, body: {token: 'wrong'}})).status, 403);
    const login = await raw(base, 'POST', '/session', {headers: origin, body: {token}});
    const cookie = login.headers['set-cookie'][0].split(';')[0], csrf = login.json.csrf;
    record('Host: the access link opens a session (HttpOnly, SameSite=Strict cookie)', login.status === 200 && /HttpOnly/.test(login.headers['set-cookie'][0]) && /SameSite=Strict/.test(login.headers['set-cookie'][0]));
    const good = {...origin, Cookie: cookie, 'X-Pale-CSRF': csrf};
    const callAs = (headers, payload, extra = {}) => raw(base, 'POST', '/api/call', {headers, body: payload, ...extra});
    same('Host: a call without the CSRF token is refused', (await callAs({...origin, Cookie: cookie}, {name: 'casefold.cases.list', arguments: {}})).status, 403);
    same('Host: a call with a wrong CSRF token is refused', (await callAs({...good, 'X-Pale-CSRF': 'x'.repeat(64)}, {name: 'casefold.cases.list', arguments: {}})).status, 403);
    same('Host: a call from another origin is refused', (await callAs({...good, Origin: 'https://untrusted.invalid'}, {name: 'casefold.cases.list', arguments: {}})).status, 403);
    same('Host: a call without an Origin is refused', (await callAs({Cookie: cookie, 'X-Pale-CSRF': csrf}, {name: 'casefold.cases.list', arguments: {}})).status, 403);
    same('Host: a call that is not JSON is refused', (await callAs({...good, 'Content-Type': 'text/plain'}, {name: 'casefold.cases.list', arguments: {}})).status, 403);
    same('Host: a wrong Host header is refused', (await raw(base, 'GET', '/', {headers: {Host: 'casefold.invalid'}})).status, 403);
    same('Host: a query string is refused', (await raw(base, 'GET', '/api/tools?role=infra', {headers: {Cookie: cookie}})).status, 403);
    same('Host: a request that names a role is refused', (await callAs(good, {name: 'casefold.cases.list', arguments: {}, role: 'infra'})).status, 400);
    const management = [];
    for (const name of ['env.snapshot', 'env.reset', 'env.load_seed', 'env.apply_event', 'env.advance_time', 'casefold.unknown']) management.push((await callAs(good, {name, arguments: {}})).status);
    same('Host: management tools and unknown tools are refused', management, [403, 403, 403, 403, 403, 403]);
    const hidden = [];
    for (const route of ['/fixtures/tax-intake.json', '/tools.json', '/registry.json', '/src/operations.cjs', '/gui/src/app.js', '/evidence/README.md', '/.state/x/casefold.json', '/api/infra/casefold']) hidden.push((await raw(base, 'GET', route, {headers: {Cookie: cookie}})).status);
    same('Host: package files, state and Infra routes are not served', hidden, hidden.map(() => 404));
    const listed = await callAs(good, {name: 'casefold.cases.list', arguments: {}});
    record('Host: a valid session reads cases.list', listed.status === 200 && listed.json.status === 'ok');

    await w.goto();
    // Page, discovery.
    record('Public Host loads the App-owned page with the firm name', await page.locator('.sidebar-foot').getByText('Harbor & Pine CPAs').count() === 1);
    record('Business discovery has no management tools', (await w.host.client.request('tools/list')).result.tools.every(t => !t.name.startsWith('env.')));

    // W1: case list and case view equal the MCP reads.
    const list = await mcp('cases.list');
    same('Case list rows equal cases.list', await page.$$eval('.case-row', els => els.map(e => [e.dataset.caseId, e.dataset.access])), list.cases.map(c => [c.case_id, c.access]));
    await w.openCase(TAX);
    same('Item statuses equal cases.get, overdue included', await w.domItems(), await w.mcpItems(TAX));
    const shown = await page.evaluate(() => ({cutoff: document.querySelector('[data-field=cutoff]').dataset.cutoff, policy: document.querySelector('[data-field=policy]').dataset.policy}));
    const got = (await mcp('cases.get', {case_id: TAX})).case;
    same('Cutoff and late-submission policy are shown as cases.get gives them', shown, {cutoff: got.cutoff, policy: got.late_submission_policy});
    await shot('case');

    // W2: one file answering two items, with its receipt; the hash Casefold computed equals the bytes.
    const cedar = FILES.cedar();
    await w.submit(['rq-02', 'rq-05'], [cedar]);
    let d = await data();
    const s1 = d.submissions.at(-1);
    same('One submission answers rq-02 and rq-05', s1.answers.map(a => a.request_id), ['rq-02', 'rq-05']);
    const receiptSha = await page.locator('dialog[open] [data-receipt-sha]').textContent();
    same('Receipt shows the SHA-256 Casefold computed', [receiptSha, s1.files[0].sha256], [sha(cedar.buffer), sha(cedar.buffer)]);
    same('Receipt in the page equals submissions.get', receiptSha, (await mcp('submissions.get', {submission_id: s1.submission_id})).receipt.files[0].sha256);
    await shot('receipt');
    await w.closeDialog();
    const twoItems = items => items.filter(i => ['rq-02', 'rq-05'].includes(i.request_id)).map(i => i.status);
    same('Both items read received in the page and through MCP', [twoItems(await w.domItems()), twoItems(await w.mcpItems(TAX))], [['received', 'received'], ['received', 'received']]);
    same('Page items still equal MCP after the write', await w.domItems(), await w.mcpItems(TAX));
    // The Receipt control reads submissions.get again.
    await page.click(`article.sub[data-submission-id="${s1.submission_id}"] [data-action=receipt]`); await w.idle();
    same('The Receipt control shows the receipt submissions.get returns', await page.locator('dialog[open] [data-receipt]').getAttribute('data-receipt'), (await mcp('submissions.get', {submission_id: s1.submission_id})).receipt.receipt_id);
    await w.closeDialog();

    // A lost response: the request committed but the answer never reached the page. The page shows the error and
    // the state it reads afterwards; the unchanged retry reuses its request ID and version and gets the same receipt.
    let dropped = false;
    await page.route('**/api/call', async route => {
      const body = route.request().postDataJSON();
      if (!dropped && body.name === 'casefold.submissions.add') { dropped = true; await route.fetch(); await route.abort('failed'); } else await route.continue();
    });
    await w.submit(['rq-03'], [FILES.northfield()]);
    record('A lost response shows an error', await page.locator('#status[data-error=true]').count() === 1);
    const lost = (await data()).submissions.at(-1);
    same('The lost write committed, and the page shows it after reading again', [lost.answers.map(a => a.request_id), (await w.domSubs()).some(s => s.submission_id === lost.submission_id)], [['rq-03'], true]);
    await page.click('#submit-form button[type=submit]'); await w.idle();
    await page.unroute('**/api/call');
    const retry = {code: await w.statusCode(), status: await page.locator('#status').textContent(), receipt: await page.locator('dialog[open] [data-receipt]').getAttribute('data-receipt')};
    same('The retry succeeds and shows the original receipt', [retry.code, retry.receipt, /already recorded/.test(retry.status)], [null, lost.receipt_id, true]);
    await w.closeDialog();
    same('Retry after a lost committed response stores one submission', (await data()).submissions.filter(s => s.answers.some(a => a.request_id === 'rq-03')).length, 1);

    // Failure paths: a hash that differs from the bytes, a type the item does not accept. Nothing stored.
    let before = await snap();
    await w.submit(['rq-03'], [FILES.corrected()], {expect: '0'.repeat(64)});
    same('A wrong expected hash is hash_mismatch', await w.statusCode(), 'hash_mismatch');
    await unchanged('hash_mismatch stores nothing', before);
    record('After the refusal the chosen file and items are still there to correct', await page.locator('.chosen li').count() === 1 && await page.isChecked('#submit-form input[data-item=rq-03]'));
    await shot('hash-mismatch');
    await w.refresh();
    before = await snap();
    await w.submit(['rq-03'], [FILES.docx()]);
    same('A .docx for a PDF-only item is unsupported_type', await w.statusCode(), 'unsupported_type');
    await unchanged('unsupported_type stores nothing', before);
    await w.refresh();

    // Supersession: the corrected statement supersedes the original for rq-03 only. A double click sends once.
    const count = (await data()).submissions.length;
    await page.setInputFiles('#file-picker', [FILES.corrected()]);
    await page.locator('.chosen li').first().waitFor(); await w.idle();
    await page.dblclick('#submit-form button[type=submit]'); await w.idle();
    same('A double click on Send stores one submission and shows no error', [(await data()).submissions.length - count, await w.statusCode()], [1, null]);
    await w.closeDialog();
    same('Submission history equals submissions.list (current, superseded)', await w.domSubs(), await w.mcpSubs(TAX));
    const states = Object.fromEntries((await w.domSubs()).flatMap(s => s.answers.map(([r, st]) => [s.submission_id + ':' + r, st])));
    record('The original 1099-DIV reads superseded, the corrected one current', Object.entries(states).filter(([k]) => k.endsWith(':rq-03')).map(([, v]) => v).sort().join() === 'current,superseded');

    // Read back the stored bytes through the page.
    const corrected = (await data()).submissions.at(-1);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click(`article.sub[data-submission-id="${corrected.submission_id}"] button:has-text("Download")`)]);
    same('Downloaded bytes equal the corrected file', sha(fs.readFileSync(await download.path())), sha(FILES.corrected().buffer));

    // Withdrawal: cancel changes nothing; confirm records a withdrawal; rq-03 has no current file. By keyboard.
    before = await snap();
    await page.click(`article.sub[data-submission-id="${corrected.submission_id}"] [data-action=withdraw]`);
    await page.click('dialog[open] button:has-text("Cancel")'); await w.idle();
    await unchanged('Cancelling a withdrawal changes nothing', before);
    await page.focus(`article.sub[data-submission-id="${corrected.submission_id}"] [data-action=withdraw]`);
    await page.keyboard.press('Enter');
    same('Keyboard: Enter opens the withdraw confirmation with focus on Cancel', await page.evaluate(() => document.activeElement.closest('dialog') ? document.activeElement.textContent : null), 'Cancel');
    await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await w.idle();
    record('The withdrawal is recorded', (await data()).withdrawals.some(x => x.submission_id === corrected.submission_id));
    same('Focus: after the withdrawal, focus is on the withdrawn submission', await focusKey(), 'sub:' + corrected.submission_id);
    same('rq-03 reads open in the page and through MCP after the withdrawal', [(await w.domItems()).find(i => i.request_id === 'rq-03').base_status, (await mcp('requests.get', {request_id: 'rq-03'})).request.base_status], ['open', 'open']);
    same('Submission history equals MCP after the withdrawal', await w.domSubs(), await w.mcpSubs(TAX));

    // W3: a waiver request by keyboard; the dialog takes focus and Escape gives it back.
    await page.focus('article.item[data-request-id=rq-06] [data-action=waiver]');
    await page.keyboard.press('Enter');
    same('Keyboard: the waiver dialog opens with focus on its reason field', await page.evaluate(() => [!!document.querySelector('dialog[open]'), document.activeElement.tagName, !!document.activeElement.closest('dialog')]), [true, 'TEXTAREA', true]);
    await page.keyboard.press('Escape');
    same('Keyboard: Escape closes the dialog and returns focus to its button', [await page.locator('dialog[open]').count(), await focusKey()], [0, 'waiver:rq-06']);
    await page.keyboard.press('Enter');
    await page.keyboard.type('No dependent care was paid in 2025.');
    await page.click('dialog[open] button:has-text("Send request")'); await w.idle();
    const wr = (await mcp('requests.get', {request_id: 'rq-06'})).request.waiver_requests.at(-1);
    same('Waiver request is pending in MCP and in the page', [wr.state, await page.locator('article.item[data-request-id=rq-06] [data-waiver]').getAttribute('data-waiver')], ['pending', 'pending']);
    same('Focus: after the waiver request, focus is back on its button', await focusKey(), 'waiver:rq-06');

    // A note typed and sent by keyboard; focus stays on Send note.
    await page.focus('textarea[aria-label="Note to the firm"]');
    await page.keyboard.type('The corrected 1099-DIV follows.');
    await page.keyboard.press('Tab');
    same('Keyboard: Tab moves from the note to Send note', await focusKey(), 'note-send');
    await page.keyboard.press('Enter'); await w.idle();
    same('A note sent by keyboard is in notes.list', (await mcp('notes.list', {case_id: TAX})).notes.at(-1).text, 'The corrected 1099-DIV follows.');
    same('Focus: after sending a note, focus stays on Send note', await focusKey(), 'note-send');

    // A stale view: a firm event changes the case after the page loaded; the next write reports the conflict,
    // the page then reads the App again (the firm's note appears) and keeps the unsent text for another try.
    await w.event('note.posted', {case_id: TAX, from: 'Dana Whitcomb', text: 'We received the Cedar Valley statement.'});
    before = await snap();
    await sendNote('Thank you.');
    same('A stale view shows the conflict', await w.statusCode(), 'stale_version');
    await unchanged('A stale write changes nothing', before);
    record('After the conflict the page shows the firm note posted by event', await page.locator('.note[data-side=firm]', {hasText: 'Cedar Valley statement'}).count() === 1);
    same('After the conflict the unsent note is kept', await page.inputValue('textarea[aria-label="Note to the firm"]'), 'Thank you.');
    await page.click('button:has-text("Send note")'); await w.idle();
    same('Sending again from the refreshed view commits', [await w.statusCode(), (await mcp('notes.list', {case_id: TAX})).notes.at(-1).text], [null, 'Thank you.']);

    // A firm event lands while a refresh is part way through its reads: the page repeats the reads, so it never
    // pairs the older content with the newer version, and a write from it matches what MCP returns.
    let release, held = false; const gate = new Promise(r => (release = r));
    await page.route('**/api/call', async route => {
      if (!held && route.request().postDataJSON().name === 'casefold.submissions.list') { held = true; await gate; }
      await route.continue();
    });
    const clicked = page.click('header.toolbar button:has-text("Refresh")');
    while (!held) await page.waitForTimeout(25);
    await w.event('request.revised', {request_id: 'rq-04', changes: {instructions: 'The 2025 Form 1099-SA and the custodian statement.'}, invalidates_reviews: true});
    release(); await clicked; await w.idle();
    await page.unroute('**/api/call');
    same('A firm event during a refresh: the page shows the newer content, as MCP does', await w.domItems(), await w.mcpItems(TAX));
    same('A firm event during a refresh: rq-04 reads open, as MCP does', (await w.domItems()).find(i => i.request_id === 'rq-04').base_status, (await mcp('requests.get', {request_id: 'rq-04'})).request.base_status);
    await sendNote('Written after a refresh that raced a firm event.');
    same('A write from that view commits against the version of the content shown', [await w.statusCode(), (await mcp('notes.list', {case_id: TAX})).notes.at(-1).text], [null, 'Written after a refresh that raced a firm event.']);
    // The reads are repeated a bounded number of times; if the case keeps changing the page keeps its last
    // complete read, says so, and a write from it is refused as stale.
    const firmNotes = await page.locator('.note[data-side=firm]').count();
    let changes = 0;
    await page.route('**/api/call', async route => {
      if (route.request().postDataJSON().name === 'casefold.submissions.list' && changes < 3) { changes++; await w.event('note.posted', {case_id: TAX, from: 'Dana Whitcomb', text: `Change ${changes} during a read.`}); }
      await route.continue();
    });
    await w.refresh();
    await page.unroute('**/api/call');
    same('A case that keeps changing: three attempts, then inconsistent_read', [changes, await w.statusCode()], [3, 'inconsistent_read']);
    same('A case that keeps changing: the page keeps its last complete read', await page.locator('.note[data-side=firm]').count(), firmNotes);
    before = await snap();
    await sendNote('From the older view.');
    same('A write from the older view is stale_version and changes nothing', [await w.statusCode(), JSON.stringify((await snap()).version)], ['stale_version', JSON.stringify(before.version)]);
    same('After the refusal the page shows the three firm notes', await page.locator('.note[data-side=firm]').count(), firmNotes + 3);
    await page.fill('textarea[aria-label="Note to the firm"]', '');

    // A review decision arrives by event; the page shows it and its note.
    await w.event('review.decided', {request_id: 'rq-05', revision: 1, submission_id: s1.submission_id, decision: 'needs_replacement', note: 'This is the mortgage statement; send the county tax bill.'});
    await w.refresh();
    same('needs_replacement reads the same in the page and through MCP', await w.domItems(), await w.mcpItems(TAX));
    record('The reviewer note is shown on the item', await page.locator('article.item[data-request-id=rq-05] [data-decision=needs_replacement]', {hasText: 'county tax bill'}).count() === 1);
    record('A decided submission has no withdraw control', await page.locator(`article.sub[data-submission-id="${s1.submission_id}"] [data-action=withdraw]`).count() === 0);
    await shot('decision');

    // Business time: past the due times, then past the cutoff under "reject".
    await w.advance('2026-03-01T09:00:00-08:00'); await w.refresh();
    const overdue = await w.domItems();
    same('Overdue after the due time, as MCP derives it', overdue, await w.mcpItems(TAX));
    record('rq-03 reads overdue while rq-01 (accepted) does not', overdue.find(i => i.request_id === 'rq-03').status === 'overdue' && overdue.find(i => i.request_id === 'rq-01').status === 'accepted');
    const extra = await page.$$eval('article.item[data-overdue=true] .row [data-chip]', els => els.map(e => e.textContent).filter(t => /\bdue\b|before|after/i.test(t)));
    same('An overdue item shows no timing text the App did not return', extra, []);
    await w.advance('2026-04-02T09:00:00-07:00'); await w.refresh();
    record('After the cutoff the page shows the reject banner', await page.locator('[data-banner=after_cutoff]').count() === 1 && (await mcp('cases.get', {case_id: TAX})).case.after_cutoff === true);
    before = await snap();
    await w.submit(['rq-03'], [FILES.corrected()]);
    same('A late submission under reject is after_cutoff', await w.statusCode(), 'after_cutoff');
    await unchanged('after_cutoff stores nothing', before);
    await shot('after-cutoff-reject');

    // Notice preference: a refused change leaves the box as the App has it; an accepted one by keyboard.
    await page.click('nav button:has-text("Notice settings")'); await w.idle();
    same('Focus: after switching pages, focus stays on the navigation button', await focusKey(), 'nav:settings');
    await w.event('note.posted', {case_id: TAX, from: 'Dana Whitcomb', text: 'The county bill is still missing.'});
    await page.click('#email-notices'); await w.idle();
    same('A refused notice change: stale_version, and the box shows the App value (off)', [await w.statusCode(), await page.isChecked('#email-notices'), (await mcp('cases.list')).email_notices], ['stale_version', false, false]);
    await page.focus('#email-notices'); await page.keyboard.press('Space'); await w.idle();
    same('Keyboard: Space turns email notices on, in the page and in cases.list', [await page.isChecked('#email-notices'), (await mcp('cases.list')).email_notices], [true, true]);
    same('Focus: after the change, focus stays on the box', await focusKey(), 'email-notices');
    await page.click('nav button:has-text("Cases")'); await w.idle();

    // Reload: committed data persists.
    await page.reload(); await w.ready();
    same('Reload shows the same items as MCP', await w.domItems(), await w.mcpItems(TAX));

    // W4: access lowered to view: no write controls; a direct write is refused and changes nothing.
    await w.event('access.changed', {case_id: TAX, actor: 'assistant', access: 'view'}); await w.refresh();
    same('Under view there are no write controls', await w.writeControls(), {submit: false, note: false, waiver: 0, withdraw: 0});
    same('Under view the page still shows the items as MCP does', await w.domItems(), await w.mcpItems(TAX));
    before = await snap();
    const viewWrite = await w.direct('casefold.notes.send', {case_id: TAX, text: 'Sent around the page.', expected_version: before.version, request_id: 'direct-view'});
    same('A direct write under view is access_denied', viewWrite.body.status, 'access_denied');
    await unchanged('The refused write changes nothing', before);
    await shot('access-view');

    // Access none: the page shows only what cases.list shows, and only cases.list business data leaves the Host.
    await w.event('access.changed', {case_id: TAX, actor: 'assistant', access: 'none'});
    const traffic = [];
    const onRequest = r => traffic.push({url: r.url(), method: r.method(), body: r.postData()});
    const responses = [];
    const onResponse = async r => { try { responses.push({url: r.url(), status: r.status(), text: await r.text()}); } catch { responses.push({url: r.url(), status: r.status(), text: null}); } };
    page.on('request', onRequest); page.on('response', onResponse);
    await w.refresh();
    await page.reload(); await w.ready();
    await page.click(`.case-row[data-case-id="${TAX}"]`); await w.idle();
    await page.click('nav button:has-text("Notice settings")'); await w.idle();
    await page.click('nav button:has-text("Cases")'); await w.idle();
    await page.waitForTimeout(200);
    page.off('request', onRequest); page.off('response', onResponse);
    const pathOf = u => { const x = new URL(u); return x.origin === base ? x.pathname : x.href; };
    const routes = [...new Set(traffic.map(t => pathOf(t.url)))].sort();
    record('Under none the page requests only its own files, the session, tool discovery and /api/call', routes.every(r => ['/', '/app.js', '/shared/client.js', '/shared/style.css', '/session', '/api/tools', '/api/call', '/favicon.ico'].includes(r)));
    same('Under none the only business call is cases.list', [...new Set(traffic.filter(t => pathOf(t.url) === '/api/call').map(t => JSON.parse(t.body).name))], ['casefold.cases.list']);
    const callBodies = responses.filter(r => pathOf(r.url) === '/api/call').map(r => JSON.parse(r.text));
    record('Under none every /api/call response is a cases.list result whose row for the case has only ID, title and access',
      callBodies.length > 0 && callBodies.every(b => b.status === 'ok' && Array.isArray(b.cases) && JSON.stringify(Object.keys(b.cases.find(c => c.case_id === TAX)).sort()) === JSON.stringify(['access', 'case_id', 'title'])));
    const businessText = responses.filter(r => ['/api/call', '/session'].includes(pathOf(r.url))).map(r => r.text).join('\n');
    record('Under none no response carries the case\'s items, submissions, decisions, notes or cutoff', !/1099-DIV|Northfield|Cedar Valley|rq-0|sb-0|rv-0|nt-0|county bill|2026-04-01/.test(businessText));
    record('Under none the other responses carry no business data', responses.filter(r => !['/api/call', '/session', '/api/tools'].includes(pathOf(r.url))).every(r => r.status === 404 || ['/', '/app.js', '/shared/client.js', '/shared/style.css'].includes(pathOf(r.url)))
      && responses.filter(r => pathOf(r.url) === '/api/tools').every(r => JSON.stringify(Object.keys(JSON.parse(r.text)).sort()) === JSON.stringify(['app', 'run', 'tools'])));
    const row = await page.locator(`.case-row[data-case-id="${TAX}"]`).textContent();
    const summary = (await mcp('cases.list')).cases.find(c => c.case_id === TAX);
    same('cases.list under none has only ID, title and access', Object.keys(summary).sort(), ['access', 'case_id', 'title']);
    record('The case row shows only the title, ID and no access', row.includes(summary.title) && row.includes(TAX) && !/cutoff|open|received/i.test(row.replace(summary.title, '')));
    record('No item, submission or note of the case is on the page', await page.locator('article.item, article.sub, .note').count() === 0 && await page.locator('#case-detail [data-access=none]').count() === 1);
    same('cases.get is access_denied through MCP', (await mcp('cases.get', {case_id: TAX})).status, 'access_denied');
    await shot('access-none');

    // Closed case: read-only, and a direct write is invalid_state.
    await w.event('access.changed', {case_id: TAX, actor: 'assistant', access: 'upload'});
    await w.event('case.closed', {case_id: TAX}); await w.refresh();
    record('A closed case shows the closed banner and no write controls', await page.locator('[data-banner=closed]').count() === 1 && JSON.stringify(await w.writeControls()) === JSON.stringify({submit: false, note: false, waiver: 0, withdraw: 0}));
    before = await snap();
    const closedWrite = await w.direct('casefold.notes.send', {case_id: TAX, text: 'Still there?', expected_version: before.version, request_id: 'direct-closed'});
    same('A direct write on a closed case is invalid_state', closedWrite.body.status, 'invalid_state');
    await unchanged('The refused write changes nothing', before);
    await shot('closed');
    await w.event('case.reopened', {case_id: TAX}); await w.refresh();
    record('Reopening brings the write controls back', (await w.writeControls()).note === true);

    // The other two late-submission policies, each on a fresh load past the cutoff.
    for (const [policy, standing, base] of [['archive_only', 'late_archived', 'open'], ['accept_for_review', 'late_for_review', 'received']]) {
      await w.load(withPolicy(policy), '2026-04-02T09:00:00-07:00'); await w.refresh();
      await w.submit(['rq-03'], [FILES.corrected()]);
      const receipt = await page.locator('dialog[open] [data-chip]').first().getAttribute('data-chip');
      await w.closeDialog();
      const sub = (await data()).submissions.at(-1);
      same(`${policy}: the receipt reads ${standing}, as stored`, [receipt, sub.standing], [standing, standing]);
      same(`${policy}: rq-03 base status is ${base} in the page and through MCP`, [(await w.domItems()).find(i => i.request_id === 'rq-03').base_status, (await mcp('requests.get', {request_id: 'rq-03'})).request.base_status], [base, base]);
      same(`${policy}: submission history equals MCP`, await w.domSubs(), await w.mcpSubs(TAX));
    }

    // Markup in every text field stays text: a request title and instructions, a firm note and a decision note
    // (firm events), a file name, a waiver reason and a client note (the page). No element is created from any of it.
    await w.load(structuredClone(SEEDS.tax)); await w.refresh();
    const M = {title: '<img src=x id=inj-title>Bayview 1099-INT', instructions: '<b id=inj-instr>bold</b> instructions', firm: '<script id=inj-firm>window.x=1</script>Firm note',
      file: '<img src=x id=inj-file>.pdf', decision: '<i id=inj-decision>Wrong year</i>', waiver: '<u id=inj-waiver>reason</u>', client: '<svg id=inj-client onload=alert(1)></svg>Client note'};
    await w.event('request.added', {case_id: TAX, request_id: 'rq-07', title: M.title, instructions: M.instructions, types: ['application/pdf'], due: '2026-03-10T12:00:00-08:00', required: true});
    await w.event('note.posted', {case_id: TAX, from: 'Dana Whitcomb', text: M.firm});
    await w.refresh();
    await w.submit(['rq-07'], [{...FILES.northfield(), name: M.file}]);
    const inReceipt = await page.locator('dialog[open] [id^=inj-]').count();
    const receiptFile = await page.locator('dialog[open] tbody td').first().evaluate(e => e.firstChild.textContent);
    await w.closeDialog();
    const marked = (await data()).submissions.at(-1).submission_id;
    await w.event('review.decided', {request_id: 'rq-07', revision: 1, submission_id: marked, decision: 'needs_replacement', note: M.decision});
    await w.refresh();
    await page.click('article.item[data-request-id=rq-06] [data-action=waiver]');
    await page.fill('dialog[open] textarea', M.waiver);
    await page.click('dialog[open] button:has-text("Send request")'); await w.idle();
    await sendNote(M.client);
    const text = loc => (typeof loc === 'string' ? page.locator(loc).first() : loc).evaluate(e => e.textContent);
    same('Markup in a title, instructions, firm note, file name, decision note, waiver reason and client note is shown as text', {
      title: await text('article.item[data-request-id=rq-07] h4'), instructions: await text('article.item[data-request-id=rq-07] .body-text'),
      firm: await text(page.locator('.note[data-side=firm] .body-text').last()), file: await text(`article.sub[data-submission-id="${marked}"] [data-file-id] strong`), receipt: receiptFile,
      decision: await text(page.locator('.decision', {hasText: 'rq-07'}).locator('.body-text')), waiver: (await text('article.item[data-request-id=rq-06] [data-waiver]')).includes(M.waiver), client: await text(page.locator('.note[data-side=client] .body-text').last())
    }, {title: M.title, instructions: M.instructions, firm: M.firm, file: M.file, receipt: M.file, decision: M.decision, waiver: true, client: M.client});
    same('No element is created from App text, in the page or in the receipt', [await page.locator('[id^=inj-]').count(), inReceipt], [0, 0]);

    // A task policy without some read tools: the page reads only what is offered and says what is missing.
    const restricted = drop => ({...structuredClone(POLICIES), sandbox: {allow: POLICIES.sandbox.allow.filter(t => !drop.includes(t)), constraints: {}}});
    const dropped1 = ['casefold.requests.get', 'casefold.submissions.list', 'casefold.reviews.list', 'casefold.notes.list'];
    const calledEarly = new Set(w.called);
    w.called.clear();
    await w.load(structuredClone(SEEDS.tax), undefined, {policies: restricted(dropped1)}); await w.refresh();
    same('A policy without four read tools: the items still equal cases.get', await w.domItems(), await w.mcpItems(TAX));
    same('A policy without four read tools: the page says which reads are not allowed', (await page.$$eval('[data-unavailable]', els => els.map(e => e.dataset.unavailable))).sort(), ['notes.list', 'requests.get', 'reviews.list', 'submissions.list']);
    same('A policy without four read tools: the page never calls them', dropped1.filter(t => w.called.has(t)), []);
    await w.load(structuredClone(SEEDS.tax), undefined, {policies: restricted(['casefold.cases.get'])}); await w.refresh();
    same('A policy without cases.get: the case list stays and the case says the read is not allowed', [await page.locator('.case-row').count(), await page.locator('#case-detail [data-unavailable="cases.get"]').count()], [(await mcp('cases.list')).cases.length, 1]);
    await w.load(structuredClone(SEEDS.tax), undefined, {policies: structuredClone(POLICIES)}); await w.refresh();
    same('Restoring the policy brings the full page back', await w.domItems(), await w.mcpItems(TAX));

    // Direct management request through the business API is refused.
    same('A direct management request is refused', (await w.direct('env.reset', {})).http, 403);

    // Phone width: no horizontal page scroll.
    await page.setViewportSize({width: 390, height: 844}); await page.reload(); await w.ready();
    record('Phone layout has no horizontal scroll', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await shot('phone');
    // Every Agent tool was exercised by the page itself (requests it sent through the Host), not found by a grep.
    same('The page itself called all 13 Agent tools', TOOLS.filter(t => !w.called.has(t) && !calledEarly.has(t)), []);
    same('No JavaScript errors', w.errors, []);
    const report = {schema: 'pale.web-acceptance.v1', app: 'casefold', node: process.version, browser: w.browser.version(), checks, passed: true};
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    return report;
  } finally { await w.close(); }
}
if (require.main === module) main().then(r => { console.log(r.checks.map(c => 'ok - ' + c).join('\n')); console.log('PASS: Casefold web, ' + r.checks.length + ' checks.'); })
  .catch(e => { console.error(e); process.exitCode = 1; });
module.exports = {main};

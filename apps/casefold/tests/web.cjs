'use strict';
// Shared by tests/browser.test.cjs and tests/evidence.capture.cjs: find the PALE checkout and Playwright,
// start the shared Web Host on Casefold's own registry, open separate Infra and Agent MCP connections on the
// same run, and drive the page with real controls. The Agent connection reads what the page shows through MCP;
// Infra loads seeds, moves the clock and applies firm events, as a task's runner would.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const pkg = path.resolve(__dirname, '..');
let root = pkg;
while (!fs.existsSync(path.join(root, 'runtime/web/server.cjs'))) { const up = path.dirname(root); if (up === root) { console.log('SKIP: no PALE checkout'); process.exit(0); } root = up; }   // skip, not fail, outside a checkout
let chromium;
try { ({chromium} = require(require.resolve('playwright', {paths: [root]}))); } catch { try { ({chromium} = require('playwright')); } catch { console.log('SKIP: run `npm ci` and `npx playwright install chromium` first'); process.exit(0); } }
const {start} = require(path.join(root, 'runtime/web/server.cjs')), {Client} = require(path.join(root, 'runtime/client.cjs'));

const binding = require('../fixtures/binding.json'), POLICIES = require('../fixtures/policies.json'), plugin = require('../plugin.cjs');
const SEEDS = {tax: require('../fixtures/tax-intake.json'), baseline: require('../fixtures/baseline.json')};
const LOADED = '2026-02-16T09:00:00-08:00';
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const file = (rel, mimeType) => ({name: path.basename(rel), mimeType, buffer: fs.readFileSync(path.join(pkg, rel))});
const FILES = {
  cedar: () => file('fixtures/files/cedar-valley-2025-annual-statement.pdf', 'application/pdf'),
  northfield: () => file('fixtures/files/northfield-1099-div-2025.pdf', 'application/pdf'),
  corrected: () => file('fixtures/files/northfield-1099-div-2025-corrected.pdf', 'application/pdf'),
  id: () => file('fixtures/files/ortiz-state-id.png', 'image/png'),
  stubs: () => file('fixtures/files/ortiz-pay-stubs.pdf', 'application/pdf'),
  docx: () => ({name: 'northfield-1099-div-2025.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('PK\u0003\u0004 synthetic word file')})
};
// The tax seed with a case-level late-submission policy (CP-2025-ROWAN is cases[1]).
const withPolicy = policy => { const d = structuredClone(SEEDS.tax); d.cases[1].late_submission_policy = policy; return d; };

async function open({run, viewport = {width: 1280, height: 900}, deviceScaleFactor = 1}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'casefold-web-'));
  const browser = await chromium.launch({headless: true});
  let host, infra, agent;
  const close = async () => {
    for (const c of [agent, infra]) if (c) await c.close();
    if (host) await host.close();
    await browser.close();
    fs.rmSync(stateDir, {recursive: true, force: true});
  };
  try {
    host = await start({app: 'casefold', registry: path.join(pkg, 'registry.json'), stateDir, run});
    infra = new Client('casefold', 'infra', host.run, stateDir, 'casefold-web-infra', {registry: host.registry}); await infra.initialize();
    agent = new Client('casefold', 'agent', host.run, stateDir, 'casefold-web-agent', {registry: host.registry}); await agent.initialize();
    const context = await browser.newContext({viewport, deviceScaleFactor, timezoneId: 'America/New_York', locale: 'en-US', acceptDownloads: true});
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    // Every Agent tool the page itself sends through the Host, for the coverage check.
    const called = new Set();
    page.on('request', r => { if (r.url().endsWith('/api/call') && r.method() === 'POST' && !r.headers()['x-casefold-test']) called.add(r.postDataJSON().name); });
    const snap = () => infra.call('env.snapshot');
    const mcp = async (name, args = {}) => agent.call('casefold.' + name, args);
    let n = 0;
    const w = {
      browser, context, page, host, infra, agent, errors, called, snap, mcp, close,
      data: async () => (await snap()).snapshot.data,
      idle: () => page.locator('#app[aria-busy=false]').waitFor(),
      async ready() { await page.waitForSelector('#status:has-text("Ready")'); await w.idle(); },
      async goto() { await page.goto(host.accessUrl); await w.ready(); },
      async refresh() { await page.click('header.toolbar button:has-text("Refresh")'); await w.idle(); },
      // Each seed loads with its own asset bundle (see `bundles` below). Without one, Core's record-only import
      // keeps the run's stored files whose owner IDs also occur in the new seed (README decision 51).
      // `policies` replaces the run's task policies (they stay in force for later loads until replaced).
      async load(data, virtual_now = LOADED, {policies} = {}) {
        const s = await snap();
        const bundle = bundles[data.account_id];
        const r = await infra.call('env.load_seed', {expected_version: s.version, request_id: `load-${run}-${++n}`, data, binding, virtual_now, ...(bundle ? {bundle} : {}), ...(policies ? {policies} : {})});
        assert.equal(r.status, 'ready', JSON.stringify(r).slice(0, 400));
      },
      async advance(to) { const s = await snap(); const r = await infra.call('env.advance_time', {expected_version: s.version, request_id: `clock-${run}-${++n}`, virtual_now: to}); assert.equal(r.status, 'committed', JSON.stringify(r)); },
      // A firm event one minute after the current virtual time (events move the clock to their time).
      async event(operation, payload, at) {
        const s = await snap();
        at = at || new Date(Date.parse(s.snapshot.virtual_now) + 60000).toISOString();
        const r = await infra.call('env.apply_event', {expected_version: s.version, event: {event_id: `ev-${run}-${++n}`, at, operation: 'casefold.' + operation, payload}});
        assert.equal(r.status, 'committed', JSON.stringify(r));
        return r;
      },
      async openCase(id) { await page.click(`.case-row[data-case-id="${id}"]`); await w.idle(); await page.locator(`#case-detail [data-case-id="${id}"]`).waitFor(); },
      // Choose files and the items they answer, optionally with an expected hash, then Send.
      async submit(items, files, {expect} = {}) {
        for (const id of items) await page.check(`#submit-form input[data-item="${id}"]`);
        await page.setInputFiles('#file-picker', files);
        await page.locator('.chosen li').nth(files.length - 1).waitFor(); await w.idle();
        if (expect) await page.fill('.chosen li input', expect);
        await page.click('#submit-form button[type=submit]'); await w.idle();
      },
      async closeDialog() { if (await page.locator('dialog[open]').count()) { await page.click('dialog[open] button:has-text("Close")'); } },
      statusCode: () => page.locator('#status').getAttribute('data-code'),
      // What the page shows, read from the DOM, and what MCP returns for the same case.
      domItems: () => page.$$eval('article.item', els => els.map(e => ({request_id: e.dataset.requestId, status: e.dataset.status, base_status: e.dataset.baseStatus}))),
      mcpItems: async id => (await mcp('cases.get', {case_id: id})).case.items.map(i => ({request_id: i.request_id, status: i.status, base_status: i.base_status})),
      domSubs: () => page.$$eval('article.sub', els => els.map(e => ({submission_id: e.dataset.submissionId, standing: e.dataset.standing, eligible: e.dataset.eligible === 'true', withdrawn: e.dataset.withdrawn === 'true',
        answers: [...e.querySelectorAll('[data-answer]')].map(a => [a.dataset.answer, a.dataset.state])}))),
      mcpSubs: async id => (await mcp('submissions.list', {case_id: id})).submissions.slice().reverse().map(s => ({submission_id: s.submission_id, standing: s.standing, eligible: s.eligible_for_review, withdrawn: !!s.withdrawal,
        answers: s.answers.map(a => [a.request_id, a.state])})),
      writeControls: () => page.evaluate(() => ({submit: !!document.querySelector('#submit-form'), note: !!document.querySelector('textarea[aria-label="Note to the firm"]'),
        waiver: document.querySelectorAll('[data-action=waiver]').length, withdraw: document.querySelectorAll('[data-action=withdraw]').length})),
      // A write sent straight to the Host's business API, bypassing the hidden controls (marked, so it does not
      // count as a call the page itself made).
      direct: (name, args) => page.evaluate(async ([name, args]) => {
        const {csrf} = await (await fetch('/session')).json();
        const r = await fetch('/api/call', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Pale-CSRF': csrf, 'X-Casefold-Test': 'direct'}, body: JSON.stringify({name, arguments: args})});
        return {http: r.status, body: await r.json()};
      }, [name, args])
    };
    // Asset bundles, both taken on this fresh run before anything is written. The tax seed is the package's own
    // seed, so its bundle is the package bundle the run started with. The baseline has no stored files: its bundle
    // is the same package dataset record restated for fixtures/baseline.json with an empty catalog, checked by Core
    // (env.validate_bundle) on this fresh run. Neither is a record-only import (dataset casefold-runtime-import).
    const fresh = structuredClone((await snap()).snapshot.resources.bundle);
    const bundles = {[SEEDS.tax.account_id]: fresh};
    const baseline = structuredClone(fresh);
    Object.assign(baseline.dataset, {dataset_id: 'casefold-baseline', description: 'Hand-authored synthetic baseline (fixtures/baseline.json): one landlord case at Maple Court Rentals with two requested items and no stored files.',
      expected_counts: {records: plugin.objects(SEEDS.baseline).length, assets: 0}});
    Object.assign(baseline.catalog, {catalog_id: 'casefold-baseline-assets', assets: []});
    baseline.blobs = {};
    const checked = await infra.call('env.validate_bundle', {data: SEEDS.baseline, bundle: baseline, binding});
    assert.equal(checked.status, 'ok', JSON.stringify(checked).slice(0, 400));
    bundles[SEEDS.baseline.account_id] = baseline;
    return w;
  } catch (e) { await close(); throw e; }
}
module.exports = {pkg, root, open, SEEDS, LOADED, FILES, POLICIES, withPolicy, sha};

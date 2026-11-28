'use strict';
// Load the delivery dataset and the scenario fixtures through the public runtime (real MCP) and read them back
// through the Agent tools: each family at the window's end, checked first with env.validate_bundle, and a task
// selection strictly before a first session on 2026-06-15 at 9:00 firm time, with nothing dated at or after the cut.
// Run from a full checkout: node apps/casefold/scripts/check-dataset.cjs
const assert = require('node:assert/strict');
const { openRun } = require('../examples/lib/run.cjs');
const { selectWithBundle, recordTimes } = require('./select-history.cjs');
const { FAMILIES, ENDS, ZONES } = require('./generate-dataset.cjs');
const { SCENARIOS, scenario } = require('./build-fixtures.cjs');
const H = require('./lib/history.cjs');
// The first session starts on 2026-06-15 at 9:00 in each firm's time zone.
const firstSession = family => H.zoned(ZONES[family]).local(2026, 6, 15, 9, 0);

async function loadAndRead(run, { seed, bundle, binding }, virtual_now) {
  const r = await openRun(run);
  try {
    const quality = await r.infra.call('env.validate_bundle', { data: seed, bundle, binding });
    assert.equal(quality.status, 'ok', JSON.stringify(quality.quality?.checks?.filter(c => c.status === 'fail')));
    const loaded = await r.load(seed, binding, virtual_now, bundle);
    const list = await r.agent.call('casefold.cases.list', {});
    assert.equal(list.cases.length, seed.cases.length);
    let items = 0, files = 0;
    for (const c of list.cases.filter(x => x.access !== 'none')) {
      const got = await r.agent.call('casefold.cases.get', { case_id: c.case_id });
      items += got.case.items.length;
      for (const s of (await r.agent.call('casefold.submissions.list', { case_id: c.case_id })).submissions) {
        for (const f of s.files) {
          const back = await r.agent.call('casefold.submissions.read', { submission_id: s.submission_id, file_id: f.file_id });
          assert.equal(H.sha(Buffer.from(back.file.base64, 'base64')), f.sha256);
          files++;
        }
      }
    }
    const snap = (await r.snap()).snapshot;
    assert.deepEqual(snap.data, seed);
    return { virtual_now, loaded: loaded.loaded, automated_pass: loaded.quality.automated_pass, cases: list.cases.length, hidden_cases: list.cases.filter(x => x.access === 'none').length, items_read: items, files_read_back: files, assets: snap.resources.bundle.catalog.assets.length };
  } finally { await r.close(); }
}

async function main() {
  const out = { scenarios: {}, families: {} };
  for (const name of Object.keys(SCENARIOS)) {
    const s = scenario(name);
    out.scenarios[name] = await loadAndRead('scenario-' + name, s, s.virtual_now);
  }
  for (const family of FAMILIES) {
    out.families[family] = { full: await loadAndRead(family + '-full', selectWithBundle(family, ENDS[family]), ENDS[family]) };
    const first = firstSession(family), part = selectWithBundle(family, first, { mode: 'before' });
    assert.equal(recordTimes(part.seed).filter(t => Date.parse(t) >= Date.parse(first)).length, 0, 'nothing at or after the first session');
    out.families[family].task_before_first_session = { cut: first, ...(await loadAndRead(family + '-task', part, first)) };
  }
  return out;
}
module.exports = { main };
if (require.main === module) main().then(r => { console.log(JSON.stringify(r, null, 2)); console.log('PASS: scenarios and dataset load through env.load_seed with their bundles and read back through MCP.'); })
  .catch(e => { console.error(e); process.exit(1); });

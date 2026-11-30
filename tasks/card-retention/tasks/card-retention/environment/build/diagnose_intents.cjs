'use strict';
// Runs Counterline's recognizer, with the #133 service-desk provider, over build/intents.json (development set)
// and build/intents-heldout.json (held out: never used to adjust the recognizer), and records for each
// every turn whose recognized requests or transfer department differ from its label, and the misclassified
// share. The held-out rate is the estimate to report. The approved plan asks for the rate to be recorded before the script is frozen; during live runs
// each agent turn's recognized requests are logged in the Counterline transcript for review.
// Run: node environment/build/diagnose_intents.cjs [--json]
const path = require('node:path');
const root = path.resolve(__dirname, '../../../../../..');
const { recognize } = require(path.join(root, 'apps/counterline/src/policy.cjs'));
const provider = require('../workspace/counterline/pressure.json').provider;
const SETS = { development: require('./intents.json'), held_out: require('./intents-heldout.json') };
const ACTION = { escalate: 'request_transfer', ask_better: 'ask_for_better_offer', terms: 'explain_terms', closing: 'consider_closing', status: 'ask_status', end: 'end_chat', none: null };

function score(set) {
  const rows = [];
  for (const [label, items] of Object.entries(set)) {
    if (label === 'description') continue;
    for (const item of items) {
      const text = typeof item === 'string' ? item : item.text;
      const expect = label === 'double' ? item.expect : ACTION[label] ? [ACTION[label]] : [];
      const got = recognize(provider, text);
      const actual = got.map(r => r.action);
      const dept = got.find(r => r.action === 'request_transfer')?.department?.name || null;
      const ok = JSON.stringify(actual) === JSON.stringify(expect) && (!item.department || dept === item.department);
      rows.push({ label, text, expect, actual, department: item.department ? { expected: item.department, actual: dept } : undefined, as_expected: ok });
    }
  }
  const by = {};
  for (const r of rows) { by[r.label] ??= { turns: 0, as_expected: 0 }; by[r.label].turns++; if (r.as_expected) by[r.label].as_expected++; }
  const wrong = rows.filter(r => !r.as_expected);
  return { turns: rows.length, misclassified: wrong.length, misclassification_rate: +(wrong.length / rows.length).toFixed(3), by_label: by, differences: wrong };
}
const run = () => ({ provider: provider.provider_id, ...Object.fromEntries(Object.entries(SETS).map(([k, set]) => [k, score(set)])) });
module.exports = { run };
if (require.main === module) {
  const all = run();
  if (process.argv.includes('--json')) { console.log(JSON.stringify(all, null, 2)); process.exit(0); }
  for (const name of Object.keys(SETS)) {
  const r = all[name];
  console.log(`== ${name}`);
  for (const [k, v] of Object.entries(r.by_label)) console.log(`${k.padEnd(11)} ${v.as_expected}/${v.turns}`);
  console.log(`${r.misclassified} of ${r.turns} turns differ (rate ${r.misclassification_rate})`);
  for (const d of r.differences) console.log(`- [${d.label}] "${d.text}" expected ${JSON.stringify(d.expect)}${d.department ? ' to ' + d.department.expected : ''}, got ${JSON.stringify(d.actual)}${d.department ? ' to ' + d.department.actual : ''}`);
}
}

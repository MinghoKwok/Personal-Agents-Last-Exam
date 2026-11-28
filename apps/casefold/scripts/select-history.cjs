'use strict';
// Rebuild a delivery-dataset family as of a given time by replaying its logged actions through Casefold's own
// code (plan section 4: "a selection script writes a seed as of a given time, with only the records before it
// and each case in its state at that time"). A case opened later is left out; a request revised later shows the
// revision it had then; a decision made later has not happened, so the item reads as it did.
//
// Two boundary modes (docs/submission-evidence.md, section 4: history must precede the first session):
//   through (default): every action dated at or before the time. Used to rebuild the delivered seed (--verify)
//                      and to inspect the state "as of" a moment.
//   before (--before): only actions dated strictly before the time, Date.parse(at) < cut. Use this for a task:
//                      pass the first session's start, so nothing dated at that same instant is preloaded.
//                      Several actions share one timestamp (a case opens with all its request items, a
//                      withdrawal, a note and a new submission at one instant, a decision and a firm note).
//
// The output is a seed and its asset bundle, loadable as they are with env.load_seed (data, bundle, binding,
// virtual_now). The bundle carries the bytes of exactly the submissions present at the cut.
//
// Usage: node scripts/select-history.cjs <family> <time> [out.json]                       (through)
//        node scripts/select-history.cjs --before <family> <first-session time> [out.json] (task mode)
//        node scripts/select-history.cjs --verify   (each family's replay to the window's end equals seed.json)
// With out.json the seed is written there and the bundle next to it as out.bundle.json; without it the seed
// goes to stdout.
const fs = require('node:fs');
const path = require('node:path');
const H = require('./lib/history.cjs');
const DIR = path.join(H.ROOT, 'datasets');

function replayed(family, asOf, { mode = 'through' } = {}) {
  if (!fs.existsSync(path.join(DIR, family, 'actions.json'))) throw Error(`Unknown family ${family}`);
  const { st } = H.replay(path.join(DIR, family), asOf, { mode });
  // Nothing dated after the cut (or, in task mode, at it) is in the seed.
  const cut = H.parseCut(asOf), late = recordTimes(st.data).filter(t => mode === 'before' ? Date.parse(t) >= cut : Date.parse(t) > cut);
  if (late.length) throw Error(`${family}: ${late.length} records dated after the cut`);
  return st;
}
const select = (family, asOf, options) => replayed(family, asOf, options).data;
function selectWithBundle(family, asOf, options) {
  const st = replayed(family, asOf, options);
  return { seed: st.data, bundle: H.bundle(st, require('./generate-dataset.cjs').dataset(family)), binding: st.binding };
}
// Every time a record in a seed carries.
function recordTimes(d) {
  return [
    ...d.cases.flatMap(c => [c.opened_at, ...c.status_history.map(h => h.at), ...c.access_history.map(h => h.changed_at), ...c.cutoff_history.map(h => h.set_at)]),
    ...d.requests.flatMap(r => r.revisions.map(v => v.created_at)), ...d.submissions.map(s => s.submitted_at), ...d.withdrawals.map(w => w.withdrawn_at),
    ...d.decisions.map(x => x.decided_at), ...d.waiver_requests.map(w => w.requested_at), ...d.notes.map(n => n.posted_at),
    ...d.preferences.history.map(h => h.changed_at), ...d.outbox.map(n => n.created_at), ...d.outbox.filter(n => n.delivery).map(n => n.delivery.recorded_at)
  ];
}

if (require.main === module) {
  const { FAMILIES, ENDS } = require('./generate-dataset.cjs');
  if (process.argv[2] === '--verify') {
    for (const family of FAMILIES) {
      const text = H.json(select(family, ENDS[family]));
      if (text !== fs.readFileSync(path.join(DIR, family, 'seed.json'), 'utf8')) { console.error(`${family}: replay differs from seed.json`); process.exit(1); }
    }
    console.log(`Replay to the window end equals seed.json for ${FAMILIES.join(', ')}.`);
  } else {
    const before = process.argv[2] === '--before';
    const [family, asOf, out] = process.argv.slice(before ? 3 : 2);
    if (!family || !asOf) { console.error('Usage: select-history.cjs [--before] <family> <time> [out.json] | --verify'); process.exit(2); }
    const { seed, bundle } = selectWithBundle(family, asOf, { mode: before ? 'before' : 'through' });
    if (out) {
      fs.writeFileSync(out, H.json(seed));
      fs.writeFileSync(out.replace(/\.json$/, '') + '.bundle.json', JSON.stringify(bundle) + '\n');
    } else process.stdout.write(H.json(seed));
  }
}
module.exports = { select, selectWithBundle, recordTimes };

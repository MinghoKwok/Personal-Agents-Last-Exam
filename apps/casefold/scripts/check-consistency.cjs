'use strict';
// The plan's consistency check (section 4, "Synthetic data and assets"), on the scenario fixtures and on every
// delivery-dataset family, offline (no runtime needed):
//   - the state replays from its logged actions and passes the seed schema and validateSeed, which checks that
//     every decision names an existing, current revision and a submission that answers it, and that every
//     stored current submission follows from the records (derived status is never stored);
//   - every file record matches the bytes it references, within the per-App budget;
//   - through the Agent tools, every receipt's SHA-256 equals the stored bytes read back with
//     submissions.read (at the end of the history and at the middle of the window);
//   - every item's derived status, as cases.get gives it, equals the status an independent reading of the
//     plan's rules gives from the raw records (oracle() below, which shares no code with src/status.cjs), at
//     every distinct action time of every history and one minute after every due time, on every case,
//     including cases the bound actor cannot see (read on a copy with the access raised);
//   - no request item is due after the cutoff in force when it was added, unless it is listed as deliberate.
// Run: node scripts/check-consistency.cjs
const path = require('node:path');
const H = require('./lib/history.cjs');
const plugin = require('../plugin.cjs');
const { FAMILIES, ENDS, MIDS } = require('./generate-dataset.cjs');
const { SCENARIOS } = require('./build-fixtures.cjs');

// ---------- the oracle: derived status from the plan's rules, from the raw records only ----------
// Plan section 2: a revision with invalidates_reviews starts a new review epoch; earlier decisions and the
// submissions that answered earlier revisions stay recorded but no longer count. The current submission is the
// latest one eligible for review (archived late files never count), unless that one was withdrawn (a withdrawal
// does not revive an older one). The latest decision of the epoch decides: waived wins; otherwise a counting
// submission reads received until a decision names it. An item past its current due time reads overdue unless
// accepted or waived.
const t = s => Date.parse(s);
function oracle(d, req, now) {
  const revisions = [...req.revisions].sort((a, b) => a.revision - b.revision), cur = revisions.at(-1);
  const epoch = revisions.filter(r => r.revision > 1 && r.invalidates_reviews).reduce((e, r) => Math.max(e, r.revision), 1);
  const withdrawn = new Set(d.withdrawals.map(w => w.submission_id));
  const answering = d.submissions.filter(s => s.eligible_for_review && s.answers.some(a => a.request_id === req.request_id)).sort((a, b) => a.seq - b.seq);
  const last = answering.at(-1);
  const counting = last && !withdrawn.has(last.submission_id) && last.answers.find(a => a.request_id === req.request_id).revision >= epoch ? last : null;
  const decided = d.decisions.filter(x => x.request_id === req.request_id && x.revision >= epoch).sort((a, b) => a.seq - b.seq).at(-1);
  let base = 'open';
  if (decided && decided.decision === 'waived') base = 'waived';
  else if (counting) base = decided && decided.submission_id === counting.submission_id ? decided.decision : 'received';
  const overdue = base !== 'accepted' && base !== 'waived' && cur.due !== null && t(now) > t(cur.due);
  return overdue ? 'overdue' : base;
}

// Items deliberately due after their case's cutoff: none. (A late upload is made late by its upload time.)
const DUE_AFTER_CUTOFF = new Set();
function dueAfterCutoff(label, d) {
  const bad = [];
  for (const r of d.requests) {
    const c = d.cases.find(x => x.case_id === r.case_id);
    for (const v of r.revisions) {
      const cut = c.cutoff_history.filter(h => t(h.set_at) <= t(v.created_at)).at(-1);
      if (cut && v.due && t(v.due) > t(cut.cutoff) && !DUE_AFTER_CUTOFF.has(`${label}:${r.request_id}`)) bad.push(`${r.request_id}@${v.revision} due ${v.due} after cutoff ${cut.cutoff}`);
    }
  }
  if (bad.length) throw Error(`${label}: ${bad.join('; ')}`);
}

// Every item's status through cases.get at one time, against the oracle.
function statusesAt(label, dir, asOf) {
  const { st } = H.replay(dir, asOf);
  const data = structuredClone(st.data);
  // Read every case, also those under none: status does not depend on access.
  for (const c of data.cases) for (const a of c.access) if (a.actor === data.bound_actor) a.level = 'view';
  const ctx = H.ctxFor({ ...st, data }, asOf, 'agent', new Map());
  let n = 0;
  for (const c of data.cases) {
    for (const i of plugin.handleTool(ctx, data, 'casefold.cases.get', { case_id: c.case_id }).result.case.items) {
      const want = oracle(st.data, st.data.requests.find(r => r.request_id === i.request_id), asOf);
      if (want !== i.status) throw Error(`${label} at ${asOf}: ${i.request_id} reads ${i.status}; the plan's rules give ${want}`);
      n++;
    }
  }
  return n;
}

function check(label, dir, asOf) {
  const { st, log } = H.replay(dir, asOf);
  const ctx = H.ctxFor(st, asOf, 'agent', new Map());
  const read = (name, args) => plugin.handleTool(ctx, st.data, `casefold.${name}`, args).result;
  let receipts = 0;
  for (const c of st.data.cases) {
    if (c.access.find(a => a.actor === st.data.bound_actor).level === 'none') continue;
    for (const s of read('submissions.list', { case_id: c.case_id }).submissions) {
      const { receipt } = read('submissions.get', { submission_id: s.submission_id });
      for (const f of receipt.files) {
        const back = read('submissions.read', { submission_id: s.submission_id, file_id: f.file_id }).file;
        if (H.sha(Buffer.from(back.base64, 'base64')) !== f.sha256) throw Error(`${label}: ${f.file_id} read back differs from its receipt`);
        receipts++;
      }
    }
  }
  dueAfterCutoff(label, st.data);
  // Status at every distinct action time up to the cut, and one minute after every due time before it.
  const cut = t(asOf);
  const times = new Set(log.actions.map(a => a.at).filter(a => t(a) <= cut));
  for (const r of st.data.requests) for (const v of r.revisions) if (v.due && t(v.due) + 60e3 <= cut) times.add(new Date(t(v.due) + 60e3).toISOString());
  let items = 0;
  for (const at of [...times].sort((a, b) => t(a) - t(b))) items += statusesAt(label, dir, at);
  return { label, at: asOf, cases: st.data.cases.length, submissions: st.data.submissions.length, files_checked: receipts, times_checked: times.size, statuses_checked: items, records: plugin.records(st.data).length };
}

if (require.main === module) {
  const out = [];
  for (const name of Object.keys(SCENARIOS)) {
    const dir = path.join(H.ROOT, 'fixtures/scenarios', name);
    out.push(check(`scenario ${name}`, dir, require(path.join(dir, 'actions.json')).virtual_now));
  }
  for (const family of FAMILIES) {
    const dir = path.join(H.ROOT, 'datasets', family);
    out.push(check(`dataset ${family}`, dir, ENDS[family]), check(`dataset ${family} (mid-2026)`, dir, MIDS[family]));
  }
  for (const r of out) console.log(`${r.label} at ${r.at}: ${r.cases} cases, ${r.submissions} submissions, ${r.records} records; ${r.files_checked} files read back; ${r.statuses_checked} item statuses at ${r.times_checked} times match the oracle`);
  console.log('Consistency: all receipts match their stored bytes, no item is due after its cutoff, and every derived status equals the plan\'s rules applied to the records.');
}
module.exports = { oracle, check };

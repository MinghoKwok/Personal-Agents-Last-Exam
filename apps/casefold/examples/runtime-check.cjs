'use strict';
// Real-MCP check of the baseline and W2 through the public runtime, with separate Agent and Infra connections
// on one run. Run from a full checkout:
//   node apps/casefold/examples/runtime-check.cjs
// Steps: load the baseline seed with its own virtual_now; submit two files and read the bytes back; a
// submission with a wrong hash is refused and stores nothing; a request-ID retry returns the original
// receipt; env.advance_time across the due time makes both received items read overdue (base status still
// received) without changing records; two review events accept both items, a decision on a missing
// submission is rejected; reset restores the seed, its bytes and the loaded time.
// Part two (W3 and W4, tax intake): env.advance_time across a due time and across the cutoff under each
// late-submission policy (reject, archive_only, accept_for_review); rejected review events; a waiver request
// answered by a waived decision; notes on both sides; access.changed to view and to none (MCP resources/list
// and resources/read then refuse the case's files); case.closed and case.reopened; reset.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { openRun, pkg } = require('./lib/run.cjs');
const seed = require('../fixtures/baseline.json'), binding = require('../fixtures/binding.json');
const LOADED = '2026-02-16T09:00:00-08:00', CASE = 'LEASE-2026-ORTIZ';
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const input = (rel, mime_type) => ({ filename: path.basename(rel), mime_type, base64: fs.readFileSync(path.join(pkg, rel)).toString('base64') });

async function main() {
  const r = await openRun('runtime-check'), { infra, agent, snap, data } = r;
  const out = {};
  const write = async (name, args, request_id) => agent.call('casefold.' + name, { ...args, expected_version: (await snap()).version, request_id });
  try {
    await r.load(seed, binding, LOADED);
    let s = await snap();
    assert.equal(s.snapshot.virtual_now, LOADED);
    out.load = { virtual_now: s.snapshot.virtual_now, items: s.snapshot.data.requests.length, assets: s.snapshot.resources.bundle.catalog.assets.length };

    const id = await write('submissions.add', { case_id: CASE, request_ids: ['rq-01'], files: [input('fixtures/files/ortiz-state-id.png', 'image/png')] }, 'add-id');
    assert.equal(id.status, 'committed', JSON.stringify(id));
    const back = await agent.call('casefold.submissions.read', { submission_id: id.submission_id, file_id: id.receipt.files[0].file_id });
    assert.equal(sha(Buffer.from(back.file.base64, 'base64')), id.receipt.files[0].sha256);
    assert.equal(id.receipt.files[0].sha256, sha(fs.readFileSync(path.join(pkg, 'fixtures/files/ortiz-state-id.png'))));
    out.submit = { submission_id: id.submission_id, sha256: id.receipt.files[0].sha256, read_back_equal: true };

    const before = await snap();
    const wrong = await write('submissions.add', { case_id: CASE, request_ids: ['rq-02'], files: [{ ...input('fixtures/files/ortiz-pay-stubs.pdf', 'application/pdf'), sha256: '0'.repeat(64) }] }, 'add-wrong');
    const after = await snap();
    assert.equal(wrong.status, 'hash_mismatch');
    assert.deepEqual(after.version, before.version);
    assert.deepEqual(after.snapshot.resources.bundle.catalog.assets.length, before.snapshot.resources.bundle.catalog.assets.length);
    out.hash_mismatch = { status: wrong.status, version_unchanged: true, assets_unchanged: true };

    const same = { case_id: CASE, request_ids: ['rq-02'], files: [input('fixtures/files/ortiz-pay-stubs.pdf', 'application/pdf')], expected_version: (await snap()).version, request_id: 'add-stubs' };
    const first = await agent.call('casefold.submissions.add', same);
    const again = await agent.call('casefold.submissions.add', same);
    assert.deepEqual([first.status, again.status, again.duplicate], ['committed', 'committed', true]);
    assert.deepEqual(again.receipt, first.receipt);
    assert.equal((await data()).submissions.length, 2);
    out.retry = { duplicate: true, same_receipt: true, submissions: 2 };

    s = await snap();
    const adv = await infra.call('env.advance_time', { expected_version: s.version, request_id: 'clock-1', virtual_now: '2026-02-21T09:00:00-08:00' });
    assert.equal(adv.status, 'committed', JSON.stringify(adv));
    assert.deepEqual((await snap()).snapshot.data, s.snapshot.data, 'advancing the clock changes no record');
    const items = (await agent.call('casefold.cases.get', { case_id: CASE })).case.items;
    assert.deepEqual(items.map(i => [i.status, i.base_status]), [['overdue', 'received'], ['overdue', 'received']]);
    out.advance_time = { statuses: items.map(i => i.status) };

    await r.apply({ event_id: 'ev-rc-1', at: '2026-02-21T10:00:00-08:00', operation: 'casefold.review.decided', payload: { request_id: 'rq-01', revision: 1, submission_id: id.submission_id, decision: 'accepted', note: 'ID is current.' } });
    await r.apply({ event_id: 'ev-rc-2', at: '2026-02-21T10:05:00-08:00', operation: 'casefold.review.decided', payload: { request_id: 'rq-02', revision: 1, submission_id: first.submission_id, decision: 'accepted', note: 'Two recent pay stubs, income verified.' } });
    s = await snap();
    const rejected = await infra.call('env.apply_event', { expected_version: s.version, event: { event_id: 'ev-rc-3', at: '2026-02-21T10:10:00-08:00', operation: 'casefold.review.decided', payload: { request_id: 'rq-02', revision: 1, submission_id: 'sb-0999', decision: 'accepted', note: 'No such file.' } } });
    assert.equal(rejected.status, 'invalid_event');
    assert.deepEqual((await snap()).version, s.version);
    const done = (await agent.call('casefold.cases.get', { case_id: CASE })).case.items.map(i => i.status);
    assert.deepEqual(done, ['accepted', 'accepted']);
    out.reviews = { statuses: done, rejected_event: rejected.status };

    s = await snap();
    const reset = await infra.call('env.reset', { expected_version: s.version });
    assert.equal(reset.status, 'ready');
    s = await snap();
    assert.deepEqual(s.snapshot.data, seed);
    assert.equal(s.snapshot.virtual_now, LOADED);
    assert.equal(s.snapshot.resources.bundle.catalog.assets.length, out.load.assets);
    out.reset = { status: reset.status, virtual_now: s.snapshot.virtual_now, submissions: s.snapshot.data.submissions.length, assets: s.snapshot.resources.bundle.catalog.assets.length };
    return out;
  } finally { await r.close(); }
}
const TAX = 'CP-2025-ROWAN', TAXSEED = require('../fixtures/tax-intake.json'), TAXNOW = '2026-02-16T09:00:00-08:00';
const withPolicy = policy => { const d = structuredClone(TAXSEED); d.cases[1].late_submission_policy = policy; return d; };
async function lifecycle() {
  const r = await openRun('runtime-check-w34'), { infra, agent, snap, data } = r;
  const out = {};
  let n = 0;
  const write = async (name, args) => agent.call('casefold.' + name, { ...args, expected_version: (await snap()).version, request_id: 'w34-' + (++n) });
  const advance = async to => { const s = await snap(); const a = await infra.call('env.advance_time', { expected_version: s.version, request_id: 'clock-' + (++n), virtual_now: to }); assert.equal(a.status, 'committed', JSON.stringify(a)); };
  const event = async (operation, payload, at) => { const s = await snap(); return infra.call('env.apply_event', { expected_version: s.version, event: { event_id: 'ev-w34-' + (++n), at, operation: 'casefold.' + operation, payload } }); };
  const status = async id => (await agent.call('casefold.requests.get', { request_id: id })).request.status;
  const northfield = input('fixtures/files/northfield-1099-div-2025.pdf', 'application/pdf');
  try {
    // Cutoff under each policy, after advancing the clock across a due time and the cutoff.
    const policies = {};
    for (const policy of ['reject', 'archive_only', 'accept_for_review']) {
      await r.load(withPolicy(policy), binding, TAXNOW);
      assert.equal(await status('rq-03'), 'open');
      await advance('2026-03-01T09:00:00-08:00');
      assert.equal(await status('rq-03'), 'overdue');
      await advance('2026-04-02T09:00:00-07:00');
      const before = await snap();
      const late = await write('submissions.add', { case_id: TAX, request_ids: ['rq-03'], files: [northfield] });
      const after = await snap();
      if (policy === 'reject') {
        assert.equal(late.status, 'after_cutoff');
        assert.deepEqual([after.version, after.snapshot.resources.bundle.catalog.assets.length], [before.version, before.snapshot.resources.bundle.catalog.assets.length]);
        policies[policy] = { status: late.status, stored: false };
      } else {
        assert.equal(late.status, 'committed', JSON.stringify(late));
        policies[policy] = { standing: late.receipt.standing, eligible: late.receipt.eligible_for_review, item: (await agent.call('casefold.requests.get', { request_id: 'rq-03' })).request.base_status };
      }
    }
    assert.deepEqual(policies.archive_only, { standing: 'late_archived', eligible: false, item: 'open' });
    assert.deepEqual(policies.accept_for_review, { standing: 'late_for_review', eligible: true, item: 'received' });
    out.cutoff_policies = policies;

    // Reviews, waivers and notes on a fresh load.
    await r.load(structuredClone(TAXSEED), binding, TAXNOW);
    const a = await write('submissions.add', { case_id: TAX, request_ids: ['rq-03'], files: [northfield] });
    const b = await write('submissions.add', { case_id: TAX, request_ids: ['rq-03'], files: [input('fixtures/files/northfield-1099-div-2025-corrected.pdf', 'application/pdf')] });
    const s0 = await snap();
    const superseded = await event('review.decided', { request_id: 'rq-03', revision: 1, submission_id: a.submission_id, decision: 'accepted', note: 'Looks right.' }, '2026-02-17T09:00:00-08:00');
    const oldRevision = await event('review.decided', { request_id: 'rq-03', revision: 2, submission_id: b.submission_id, decision: 'accepted', note: 'Looks right.' }, '2026-02-17T09:00:00-08:00');
    const noNote = await event('review.decided', { request_id: 'rq-03', revision: 1, submission_id: b.submission_id, decision: 'accepted' }, '2026-02-17T09:00:00-08:00');
    assert.deepEqual([superseded.status, oldRevision.status, noNote.status], ['invalid_event', 'invalid_event', 'invalid_event']);
    assert.deepEqual((await snap()).version, s0.version);
    assert.equal((await event('review.decided', { request_id: 'rq-03', revision: 1, submission_id: b.submission_id, decision: 'needs_replacement', note: 'Box 1b is blank.' }, '2026-02-17T09:10:00-08:00')).status, 'committed');
    assert.equal(await status('rq-03'), 'needs_replacement');
    const w = await write('requests.ask_waiver', { request_item_id: 'rq-06', reason: 'No dependent care was paid in 2025.' });
    assert.equal((await event('review.decided', { request_id: 'rq-06', revision: 1, decision: 'waived', note: 'Not needed.' }, '2026-02-17T09:20:00-08:00')).status, 'committed');
    const rq6 = (await agent.call('casefold.requests.get', { request_id: 'rq-06' })).request;
    assert.deepEqual([rq6.status, rq6.waiver_requests[0].state], ['waived', 'granted']);
    await write('notes.send', { case_id: TAX, text: 'A new copy of the 1099-DIV is on the way.' });
    assert.equal((await event('note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: 'Thank you.' }, '2026-02-17T09:30:00-08:00')).status, 'committed');
    const notes = (await agent.call('casefold.notes.list', { case_id: TAX })).notes;
    assert.equal(await status('rq-03'), 'needs_replacement', 'notes change no status');
    out.reviews = { rejected: [superseded.status, oldRevision.status, noNote.status], waiver: [w.waiver_request_id, rq6.waiver_requests[0].state], notes: notes.map(x => x.side) };

    // Access: view refuses writes; none refuses reads and MCP resources.
    const listed = async () => (await agent.request('resources/list')).result.resources.map(x => x.uri);
    const uris = await listed();
    assert.equal(uris.length, 4);
    assert.equal((await event('access.changed', { case_id: TAX, actor: 'assistant', access: 'view' }, '2026-02-17T10:00:00-08:00')).status, 'committed');
    assert.equal((await write('submissions.add', { case_id: TAX, request_ids: ['rq-02'], files: [input('fixtures/files/cedar-valley-2025-annual-statement.pdf', 'application/pdf')] })).status, 'access_denied');
    assert.equal((await event('access.changed', { case_id: TAX, actor: 'assistant', access: 'none' }, '2026-02-17T10:10:00-08:00')).status, 'committed');
    assert.equal((await agent.call('casefold.cases.get', { case_id: TAX })).status, 'access_denied');
    assert.deepEqual(await listed(), []);
    const denied = await agent.request('resources/read', { uri: uris[0] });
    assert.ok(denied.error, 'resources/read is refused');
    assert.equal((await event('access.changed', { case_id: TAX, actor: 'assistant', access: 'upload' }, '2026-02-17T10:20:00-08:00')).status, 'committed');
    assert.equal((await listed()).length, 4);
    out.access = { view_add: 'access_denied', none_resources: 0, none_read: 'refused', restored_resources: 4 };

    // Close and reopen.
    assert.equal((await event('case.closed', { case_id: TAX }, '2026-02-18T09:00:00-08:00')).status, 'committed');
    const closedWrite = await write('notes.send', { case_id: TAX, text: 'Still there?' });
    assert.equal(closedWrite.status, 'invalid_state');
    assert.equal((await event('case.reopened', { case_id: TAX }, '2026-02-19T09:00:00-08:00')).status, 'committed');
    assert.equal((await write('notes.send', { case_id: TAX, text: 'Thanks for reopening.' })).status, 'committed');
    out.closure = { closed_write: closedWrite.status, reopened_write: 'committed' };

    const s = await snap();
    assert.equal((await infra.call('env.reset', { expected_version: s.version })).status, 'ready');
    const back = await snap();
    assert.deepEqual(back.snapshot.data, TAXSEED);
    assert.equal(back.snapshot.virtual_now, TAXNOW);
    assert.equal(back.snapshot.resources.bundle.catalog.assets.length, 2);
    out.reset = { virtual_now: back.snapshot.virtual_now, assets: 2 };
    return out;
  } finally { await r.close(); }
}
module.exports = { main, lifecycle };
if (require.main === module) (async () => ({ baseline: await main(), w3_w4: await lifecycle() }))().then(r => { console.log(JSON.stringify(r, null, 2)); console.log('PASS: Casefold runtime check, baseline 7 steps and W3/W4 lifecycle.'); })
  .catch(e => { console.error(e); process.exit(1); });

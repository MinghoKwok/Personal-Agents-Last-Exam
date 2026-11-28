'use strict';
// Business tests for every row of the approved plan's workflow table (#222, section 4): T00 to T18.
const test = require('node:test');
const assert = require('node:assert/strict');
const plugin = require('../plugin.cjs');
const { fixture, file, bytesOf, sha, fileProblems, packageBlobs, sequence } = require('./harness.cjs');
const { core } = require('./core.cjs');
const BASELINE = require('../fixtures/baseline.json');
const TAX = 'CP-2025-ROWAN';
const LEASE = 'LEASE-2026-ORTIZ';
const ORIGINAL = 'fixtures/files/northfield-1099-div-2025.pdf';
const CORRECTED = 'fixtures/files/northfield-1099-div-2025-corrected.pdf';
const CEDAR = 'fixtures/files/cedar-valley-2025-annual-statement.pdf';
const ID_PNG = 'fixtures/files/ortiz-state-id.png';
const STUBS = 'fixtures/files/ortiz-pay-stubs.pdf';
const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

let n = 0;
const ev = (at, operation, payload) => ({ event_id: `ev-cf-${String(++n).padStart(4, '0')}`, at, operation: `casefold.${operation}`, payload });
const decide = (at, request_id, revision, submission_id, decision = 'accepted', note = 'Reviewed; complete and legible.') =>
  ev(at, 'review.decided', { request_id, revision, ...(submission_id ? { submission_id } : {}), decision, note });
const req = (f, request_id) => f.call('casefold.requests.get', { request_id }).request;
const status = (f, request_id) => req(f, request_id).status;
const submit = (f, case_id, request_ids, files) => f.call('casefold.submissions.add', { case_id, request_ids, files });
const answer = (f, submission_id, request_id) => f.call('casefold.submissions.get', { submission_id }).submission.answers.find(a => a.request_id === request_id);
// An invalid operation throws the given error and leaves business data and stored bytes exactly as they were.
// The harness hands each handler the stored data itself, not a copy, and does not roll back a failed handler,
// so this checks that the handler validated everything before it changed data or stored bytes.
function unchanged(f, fn, code) {
  const data = f.data, blobs = f.blobs;
  assert.throws(fn, e => e.code === code, `expected ${code}`);
  assert.deepEqual(f.data, data);
  assert.deepEqual(f.blobs, blobs);
}

test('T00 baseline: a landlord requests an ID and proof of income; both are submitted and accepted', () => {
  const f = fixture({ seed: BASELINE });
  const before = f.call('casefold.cases.get', { case_id: LEASE }).case;
  assert.deepEqual(before.items.map(i => [i.request_id, i.status]), [['rq-01', 'open'], ['rq-02', 'open']]);
  assert.equal(before.late_submission_policy, 'accept_for_review');
  const id = file(ID_PNG, 'image/png', { sha256: sha(bytesOf(ID_PNG)) });
  const a = submit(f, LEASE, ['rq-01'], [id]);
  const b = submit(f, LEASE, ['rq-02'], [file(STUBS, PDF)]);
  for (const [r, path] of [[a, ID_PNG], [b, STUBS]]) {
    assert.equal(r.receipt.case_id, LEASE);
    assert.equal(r.receipt.files[0].sha256, sha(bytesOf(path)));
    assert.equal(r.receipt.files[0].size, bytesOf(path).length);
    assert.equal(r.receipt.standing, 'on_time');
  }
  assert.deepEqual([status(f, 'rq-01'), status(f, 'rq-02')], ['received', 'received']);
  f.event(decide('2026-02-17T10:00:00-08:00', 'rq-01', 1, a.submission_id, 'accepted', 'ID is current.'));
  f.event(decide('2026-02-17T10:05:00-08:00', 'rq-02', 1, b.submission_id));
  assert.deepEqual([status(f, 'rq-01'), status(f, 'rq-02')], ['accepted', 'accepted']);
  assert.equal(f.call('casefold.cases.list').cases[0].items_by_status.accepted, 2);
  const stored = f.call('casefold.submissions.read', { submission_id: a.submission_id, file_id: a.receipt.files[0].file_id }).file;
  assert.ok(Buffer.from(stored.base64, 'base64').equals(bytesOf(ID_PNG)));
  // Control: a submission to an unknown case is not_found and stores nothing.
  unchanged(f, () => submit(f, 'LEASE-0000-NOBODY', ['rq-01'], [file(STUBS, PDF)]), 'not_found');
});

test('T01 cases.list and cases.get show current revisions and derived status; reads change nothing', () => {
  const f = fixture();
  const data = f.data, blobs = f.blobs;
  const list = f.call('casefold.cases.list');
  assert.equal(list.firm.name, 'Harbor & Pine CPAs');
  assert.equal(list.bound_actor, 'assistant');
  assert.deepEqual(list.cases.map(c => [c.case_id, c.status]), [['CP-2024-ROWAN', 'closed'], [TAX, 'open']]);
  assert.deepEqual(list.cases[1].items_by_status, { open: 3, received: 0, accepted: 2, needs_replacement: 0, waived: 0, overdue: 1 });
  const c = f.call('casefold.cases.get', { case_id: TAX }).case;
  assert.equal(c.cutoff, '2026-04-01T17:00:00-07:00');
  assert.deepEqual([c.late_submission_policy, c.policy_source, c.access, c.after_cutoff], ['reject', 'firm', 'upload', false]);
  assert.deepEqual(c.items.map(i => [i.request_id, i.current_revision.revision, i.status]),
    [['rq-01', 1, 'accepted'], ['rq-02', 1, 'open'], ['rq-03', 1, 'open'], ['rq-04', 1, 'accepted'], ['rq-05', 1, 'open'], ['rq-06', 1, 'overdue']]);
  assert.equal(c.items[0].current_revision.title, 'Form W-2, Ridgeline Logistics');
  assert.equal(c.items[0].latest_decision_id, 'rv-0001');
  assert.equal(req(f, 'rq-01').revisions.length, 1);
  f.call('casefold.submissions.list', { case_id: TAX });
  f.call('casefold.submissions.get', { submission_id: 'sb-0001' });
  f.call('casefold.submissions.read', { submission_id: 'sb-0001', file_id: 'sb-0001-f1' });
  f.call('casefold.reviews.list', { case_id: TAX });
  // Business data and stored bytes are byte-identical after every read.
  assert.equal(JSON.stringify(f.data), JSON.stringify(data));
  assert.equal(JSON.stringify(f.blobs), JSON.stringify(blobs));
  unchanged(f, () => f.call('casefold.cases.get', { case_id: 'CP-1999-NOBODY' }), 'not_found');
  unchanged(f, () => f.call('casefold.requests.get', { request_id: 'rq-99' }), 'not_found');
});

test('T02 request.added adds an open item with revision 1; a closed case or a duplicate ID is rejected', () => {
  const f = fixture();
  const added = ev('2026-02-17T08:00:00-08:00', 'request.added', { case_id: TAX, request_id: 'rq-07', title: '1099-INT, Bayview', types: [PDF], due: '2026-03-10T12:00:00-08:00', required: true });
  f.event(added);
  const r = req(f, 'rq-07');
  assert.deepEqual([r.status, r.revision_count, r.current_revision.created_at, r.current_revision.event_id, r.current_revision.instructions], ['open', 1, added.at, added.event_id, null]);
  assert.equal(f.call('casefold.cases.get', { case_id: TAX }).case.items.length, 7);
  const later = '2026-02-17T09:00:00-08:00';
  unchanged(f, () => f.event(ev(later, 'request.added', { ...added.payload, title: 'Again' })), 'invalid_event');
  unchanged(f, () => f.event(ev(later, 'request.added', { ...added.payload, case_id: 'CP-2024-ROWAN', request_id: 'rq-2024-08' })), 'invalid_event');
  unchanged(f, () => f.event(ev(later, 'request.added', { ...added.payload, case_id: 'CP-1999-NOBODY', request_id: 'rq-08' })), 'invalid_event');
  const g = fixture({ seed: BASELINE });
  unchanged(g, () => g.event(ev(later, 'request.added', { case_id: LEASE, request_id: 'rq-03', title: 'Rental history', types: ['text/plain'], due: null, required: false })), 'invalid_event');
});

test('T03 a revision that only moves the due time keeps an accepted item accepted; overdue only while not accepted or waived', () => {
  const f = fixture();
  // Past due but accepted reads accepted; past due and open reads overdue.
  assert.deepEqual([status(f, 'rq-01'), status(f, 'rq-04'), status(f, 'rq-06')], ['accepted', 'accepted', 'overdue']);
  assert.deepEqual([req(f, 'rq-06').base_status, req(f, 'rq-06').overdue], ['open', true]);
  f.event(ev('2026-02-17T08:00:00-08:00', 'request.revised', { request_id: 'rq-01', changes: { due: '2026-03-06T17:00:00-08:00' }, invalidates_reviews: false }));
  const r1 = req(f, 'rq-01');
  assert.deepEqual([r1.status, r1.current_revision.revision, r1.reviews_apply_from_revision, r1.latest_decision_id], ['accepted', 2, 1, 'rv-0001']);
  assert.equal(r1.revisions[0].due, '2026-02-13T17:00:00-08:00', 'revision 1 is unchanged');
  assert.equal(f.call('casefold.reviews.list', { case_id: TAX, request_id: 'rq-01' }).decisions[0].applies, true);
  // Moving rq-06's due time later makes it open, not overdue.
  f.event(ev('2026-02-17T08:05:00-08:00', 'request.revised', { request_id: 'rq-06', changes: { due: '2026-03-13T17:00:00-07:00' }, invalidates_reviews: false }));
  assert.equal(status(f, 'rq-06'), 'open');
  // A received item reads overdue once its due time passes, and accepted again once decided.
  const s = submit(f, TAX, ['rq-02'], [file(CEDAR, PDF)]);
  f.at('2026-03-01T09:00:00-08:00');
  assert.deepEqual([req(f, 'rq-02').base_status, status(f, 'rq-02')], ['received', 'overdue']);
  f.event(decide('2026-03-02T10:00:00-08:00', 'rq-02', 1, s.submission_id));
  assert.equal(status(f, 'rq-02'), 'accepted');
  // A revision must change something.
  unchanged(f, () => f.event(ev('2026-03-02T11:00:00-08:00', 'request.revised', { request_id: 'rq-01', changes: { due: '2026-03-06T17:00:00-08:00' }, invalidates_reviews: false })), 'invalid_event');
  unchanged(f, () => f.event(ev('2026-03-02T11:00:00-08:00', 'request.revised', { request_id: 'rq-01', changes: {}, invalidates_reviews: false })), 'invalid_event');
  unchanged(f, () => f.event(ev('2026-03-02T11:00:00-08:00', 'request.revised', { request_id: 'rq-99', changes: { title: 'x' }, invalidates_reviews: false })), 'invalid_event');
});

test('T04 a revision that invalidates reviews makes an accepted item open; the earlier decision stays recorded', () => {
  const f = fixture();
  const decisionsBefore = f.data.decisions;
  f.event(ev('2026-02-17T08:00:00-08:00', 'request.revised', { request_id: 'rq-04', changes: { instructions: 'The 2025 Form 1099-SA and your December HSA statement, which shows the 2025 contributions.', due: '2026-03-02T17:00:00-08:00' }, invalidates_reviews: true }));
  const r = req(f, 'rq-04');
  assert.deepEqual([r.status, r.current_revision.revision, r.reviews_apply_from_revision, r.latest_decision_id], ['open', 2, 2, null]);
  assert.equal(r.current_revision.title, 'Form 1099-SA, Quillmont HSA', 'unchanged fields carry over');
  const listed = f.call('casefold.reviews.list', { case_id: TAX, request_id: 'rq-04' }).decisions;
  assert.deepEqual(listed.map(d => [d.decision_id, d.revision, d.decision, d.applies]), [['rv-0002', 1, 'accepted', false]]);
  assert.deepEqual(f.data.decisions, decisionsBefore, 'decisions are never edited');
  // The submission is still held, but no longer counts for the current revision.
  assert.deepEqual(answer(f, 'sb-0002', 'rq-04'), { request_id: 'rq-04', revision: 1, state: 'current', counts_for_current_revision: false });
  // Decisions on the old revision, or on the submission that answered it, no longer apply.
  unchanged(f, () => f.event(decide('2026-02-17T09:00:00-08:00', 'rq-04', 1, 'sb-0002')), 'invalid_event');
  unchanged(f, () => f.event(decide('2026-02-17T09:00:00-08:00', 'rq-04', 2, 'sb-0002')), 'invalid_event');
  // A new submission answers revision 2 and makes the item received.
  const s = submit(f, TAX, ['rq-04'], [file('assets/quillmont-2025-form-1099-sa.pdf', PDF, { filename: 'quillmont-2025-1099-sa-and-december-statement.pdf' })]);
  assert.equal(s.receipt.items[0].revision, 2);
  assert.equal(status(f, 'rq-04'), 'received');
  assert.equal(answer(f, 'sb-0002', 'rq-04').state, 'superseded');
});

test('T05 a submission returns a receipt with the SHA-256 Casefold computed', () => {
  const f = fixture();
  const out = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  const bytes = bytesOf(ORIGINAL);
  assert.equal(out.submission_id, 'sb-0003');
  assert.deepEqual(out.receipt, {
    receipt_id: 'rc-0003', case_id: TAX, submission_id: 'sb-0003', submitted_at: '2026-02-16T09:00:00-08:00', actor: 'assistant',
    items: [{ request_id: 'rq-03', revision: 1, title: 'Form 1099-DIV, Northfield Investments' }],
    files: [{ file_id: 'sb-0003-f1', filename: 'northfield-1099-div-2025.pdf', mime_type: PDF, size: bytes.length, sha256: sha(bytes) }],
    standing: 'on_time', eligible_for_review: true
  });
  assert.deepEqual(f.call('casefold.submissions.get', { submission_id: 'sb-0003' }).receipt, out.receipt);
  assert.equal(status(f, 'rq-03'), 'received');
  // A supplied hash is checked, and accepted when it equals the bytes.
  const again = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF, { sha256: sha(bytes) })]);
  assert.equal(again.receipt.files[0].sha256, sha(bytes));
  assert.ok(f.logs.some(l => l.step === 'casefold.submission.stored'));
});

test('T06 a corrected file supersedes the earlier one for that item only; one file can answer two items', () => {
  const f = fixture();
  const original = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  const both = submit(f, TAX, ['rq-02', 'rq-05'], [file(CEDAR, PDF)]);
  assert.equal(both.receipt.files.length, 1);
  assert.deepEqual(both.receipt.items.map(i => i.request_id), ['rq-02', 'rq-05']);
  assert.deepEqual([req(f, 'rq-02').current_submission_id, req(f, 'rq-05').current_submission_id], [both.submission_id, both.submission_id]);
  assert.deepEqual([status(f, 'rq-02'), status(f, 'rq-05')], ['received', 'received']);
  const corrected = submit(f, TAX, ['rq-03'], [file(CORRECTED, PDF)]);
  assert.equal(req(f, 'rq-03').current_submission_id, corrected.submission_id);
  assert.equal(answer(f, original.submission_id, 'rq-03').state, 'superseded');
  assert.equal(answer(f, both.submission_id, 'rq-02').state, 'current');
  // A new file for rq-05 alone supersedes the shared submission for rq-05, not for rq-02.
  const bill = submit(f, TAX, ['rq-05'], [file(ID_PNG, 'image/png', { filename: 'county-tax-receipt.png' })]);
  assert.deepEqual([answer(f, both.submission_id, 'rq-02').state, answer(f, both.submission_id, 'rq-05').state], ['current', 'superseded']);
  assert.equal(req(f, 'rq-05').current_submission_id, bill.submission_id);
  // A decision can only name the current submission for the item.
  unchanged(f, () => f.event(decide('2026-02-17T09:00:00-08:00', 'rq-03', 1, original.submission_id)), 'invalid_event');
  f.event(decide('2026-02-17T09:00:00-08:00', 'rq-02', 1, both.submission_id));
  assert.deepEqual([status(f, 'rq-02'), status(f, 'rq-05')], ['accepted', 'received']);
});

test('T07 stored bytes read back equal to the file sent; superseded submissions stay readable', () => {
  const f = fixture();
  const original = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  const corrected = submit(f, TAX, ['rq-03'], [file(CORRECTED, PDF)]);
  const read = (s) => Buffer.from(f.call('casefold.submissions.read', { submission_id: s.submission_id, file_id: s.receipt.files[0].file_id }).file.base64, 'base64');
  assert.ok(read(corrected).equals(bytesOf(CORRECTED)));
  assert.ok(read(original).equals(bytesOf(ORIGINAL)));
  assert.notEqual(sha(read(original)), sha(read(corrected)));
  const listed = f.call('casefold.submissions.list', { case_id: TAX, request_id: 'rq-03' }).submissions;
  assert.deepEqual(listed.map(s => [s.submission_id, s.answers[0].state]), [[original.submission_id, 'superseded'], [corrected.submission_id, 'current']]);
  assert.equal(f.call('casefold.submissions.list', { case_id: TAX }).submissions.length, 4);
  unchanged(f, () => f.call('casefold.submissions.read', { submission_id: original.submission_id, file_id: 'sb-0003-f9' }), 'not_found');
  unchanged(f, () => f.call('casefold.submissions.get', { submission_id: 'sb-0999' }), 'not_found');
});

test('T07 (Core) bytes go through the real ctx.assets and read back through submissions.read', t => {
  const c = core();
  if (!c) return t.skip('Not inside a PALE checkout with runtime/registrations/casefold.json');
  const out = c.write('casefold.submissions.add', { case_id: TAX, request_ids: ['rq-03'], files: [file(CORRECTED, PDF)] }, 'core-add-1');
  assert.equal(out.status, 'committed', JSON.stringify(out));
  const asset = c.state.resources.bundle.catalog.assets.find(a => a.subjects[0].object_id === out.submission_id);
  assert.deepEqual([asset.integrity.sha256, asset.integrity.bytes], [sha(bytesOf(CORRECTED)), bytesOf(CORRECTED).length]);
  const back = c.read('casefold.submissions.read', { submission_id: out.submission_id, file_id: out.receipt.files[0].file_id });
  assert.ok(Buffer.from(back.file.base64, 'base64').equals(bytesOf(CORRECTED)));
  const seeded = c.read('casefold.submissions.read', { submission_id: 'sb-0001', file_id: 'sb-0001-f1' });
  assert.ok(Buffer.from(seeded.file.base64, 'base64').equals(bytesOf('assets/ridgeline-w2-2025.pdf')));
  const png = c.write('casefold.submissions.add', { case_id: TAX, request_ids: ['rq-05'], files: [file(ID_PNG, 'image/png')] }, 'core-add-2');
  assert.equal(png.status, 'committed', 'image dimensions are read from the bytes for Core');
});

test('T08 a hash mismatch, an unsupported type or an oversized file is refused and nothing is stored', () => {
  const f = fixture();
  const wrong = file(ORIGINAL, PDF, { sha256: sha(bytesOf(CORRECTED)) });
  unchanged(f, () => submit(f, TAX, ['rq-03'], [wrong]), 'hash_mismatch');
  // One good file and one bad: the whole submission fails.
  unchanged(f, () => submit(f, TAX, ['rq-02', 'rq-05'], [file(CEDAR, PDF), wrong]), 'hash_mismatch');
  const docx = { filename: 'northfield-1099-div-2025.docx', mime_type: DOCX, base64: Buffer.from('PK\u0003\u0004 synthetic word file').toString('base64') };
  unchanged(f, () => submit(f, TAX, ['rq-03'], [docx]), 'unsupported_type');
  unchanged(f, () => submit(f, TAX, ['rq-03'], [file(ID_PNG, 'image/png')]), 'unsupported_type'); // rq-03 is PDF only
  unchanged(f, () => submit(f, TAX, ['rq-03'], [{ ...file(ID_PNG, 'image/png'), mime_type: PDF, filename: 'not-really.pdf' }]), 'invalid_attachment');
  unchanged(f, () => submit(f, TAX, ['rq-03'], [{ filename: 'x.pdf', mime_type: PDF, base64: 'JVBERi0x' + '=' }]), 'invalid_attachment');
  const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(270000, 0x20), Buffer.from('\n%%EOF\n')]);
  unchanged(f, () => submit(f, TAX, ['rq-03'], [{ filename: 'big.pdf', mime_type: PDF, base64: big.toString('base64') }]), 'too_large');
  unchanged(f, () => submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF), file(ORIGINAL, PDF)]), 'invalid_arguments');
  unchanged(f, () => submit(f, TAX, ['rq-01'], [file(ORIGINAL, PDF)]), 'invalid_state'); // rq-01 is accepted
  unchanged(f, () => submit(f, TAX, ['rq-99'], [file(ORIGINAL, PDF)]), 'not_found');
  unchanged(f, () => submit(f, 'CP-2024-ROWAN', ['rq-03'], [file(ORIGINAL, PDF)]), 'invalid_state'); // closed case
  // The per-App asset budget (64 files): the file that would exceed it is too_large.
  const note = i => ({ filename: `care-${i}.txt`, mime_type: 'text/plain', base64: Buffer.from(`Synthetic child care note ${i}.`).toString('base64') });
  for (let s = 0; s < 8; s++) submit(f, TAX, ['rq-06'], Array.from({ length: s < 7 ? 8 : 6 }, (_, i) => note(s * 8 + i)));
  assert.equal(f.data.submissions.reduce((k, s) => k + s.files.length, 0), 64);
  unchanged(f, () => submit(f, TAX, ['rq-06'], [note(99)]), 'too_large');
});

test('T09 withdrawal before any decision; a decided submission cannot be withdrawn', () => {
  const f = fixture();
  const s = submit(f, TAX, ['rq-02', 'rq-05'], [file(CEDAR, PDF)]);
  const w = f.call('casefold.submissions.withdraw', { submission_id: s.submission_id });
  assert.deepEqual(w.items_without_submission, ['rq-02', 'rq-05']);
  assert.deepEqual([status(f, 'rq-02'), status(f, 'rq-05')], ['open', 'open']);
  const view = f.call('casefold.submissions.get', { submission_id: s.submission_id }).submission;
  assert.deepEqual([view.withdrawal.withdrawal_id, view.answers.map(a => a.state)], [w.withdrawal_id, ['withdrawn', 'withdrawn']]);
  assert.ok(f.call('casefold.submissions.read', { submission_id: s.submission_id, file_id: view.files[0].file_id }).file.base64, 'withdrawn bytes stay readable');
  unchanged(f, () => f.call('casefold.submissions.withdraw', { submission_id: s.submission_id }), 'invalid_state');
  unchanged(f, () => f.event(decide('2026-02-17T09:00:00-08:00', 'rq-02', 1, s.submission_id)), 'invalid_event');
  unchanged(f, () => f.call('casefold.submissions.withdraw', { submission_id: 'sb-0001' }), 'invalid_state'); // decided (rv-0001)
  unchanged(f, () => f.call('casefold.submissions.withdraw', { submission_id: 'sb-0999' }), 'not_found');
});

test('T09 (Core) a retry with the same request ID returns the original receipt; a failed submission stores nothing', t => {
  const c = core();
  if (!c) return t.skip('Retry: not inside a PALE checkout with runtime/registrations/casefold.json');
  const args = { case_id: TAX, request_ids: ['rq-03'], files: [file(ORIGINAL, PDF)] };
  // A retry resends the identical request: same arguments, same expected_version, same request ID.
  const same = { ...args, expected_version: { epoch: c.state.epoch, revision: c.state.revision }, request_id: 'retry-1' };
  const first = c.raw('casefold.submissions.add', same);
  assert.equal(first.status, 'committed');
  const second = c.raw('casefold.submissions.add', same);
  assert.equal(second.duplicate, true);
  assert.deepEqual(second.receipt, first.receipt);
  assert.equal(c.state.data.submissions.length, 3, 'a retried request ID stores one submission');
  assert.equal(c.state.resources.bundle.catalog.assets.length, 3, 'and one set of bytes');
  const conflict = c.write('casefold.submissions.add', { ...args, request_ids: ['rq-02'] }, 'retry-1');
  assert.equal(conflict.status, 'idempotency_conflict');
  // A failed submission through Core stores no bytes and changes no version.
  const before = c.state;
  const failed = c.write('casefold.submissions.add', { ...args, files: [file(ORIGINAL, PDF, { sha256: '0'.repeat(64) })] }, 'retry-2');
  assert.equal(failed.status, 'hash_mismatch');
  assert.deepEqual([c.state.revision, c.state.resources.bundle.catalog.assets.length], [before.revision, before.resources.bundle.catalog.assets.length]);
});

test('package assets match the seeded file records, and diagnostics never change results', () => {
  const catalog = require('../contribution/assets.catalog.json');
  const seed = require('../fixtures/tax-intake.json');
  for (const s of seed.submissions) for (const fr of s.files) {
    const a = catalog.assets.find(x => x.asset_id === fr.asset_id);
    assert.deepEqual([a.integrity.sha256, a.integrity.bytes, a.subjects[0].object_id], [fr.sha256, fr.size, s.submission_id]);
    assert.equal(sha(bytesOf(a.storage.path)), fr.sha256);
  }
  const on = fixture(), off = fixture({ logging: false });
  for (const g of [on, off]) submit(g, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  assert.deepEqual(on.data, off.data);
  assert.ok(on.logs.length > 0);
});

// ---------------- review follow-up: seed replay, access, decisions, cutoff policies, filenames ----------------
const TAXSEED = require('../fixtures/tax-intake.json');
// A seed edit, numbered 1 to N again afterwards (tests/harness.cjs sequence).
const seedWith = fn => { const d = structuredClone(TAXSEED); fn(d); return sequence(d); };
const extraSub = (d, over) => {
  const s = structuredClone(d.submissions[0]);
  Object.assign(s, { submission_id: 'sb-0003', receipt_id: 'rc-0003' }, over);
  s.files[0] = { ...s.files[0], file_id: 'sb-0003-f1', filename: 'ridgeline-w2-2025-copy.pdf', asset_id: 'as-sb-0003-f1' };
  d.submissions.push(s);
  return s;
};
// Seed edits that keep the histories consistent: an access change from `at` on, a closure at `at`.
const lowerAccess = (d, level, at = '2026-02-01T09:00:00-08:00') => { const a = d.cases[1].access[1]; Object.assign(a, { level, changed_at: at }); d.cases[1].access_history.push({ ...a }); };
const initialAccess = (d, level) => { d.cases[1].access[1].level = level; d.cases[1].access_history[1].level = level; };
const closeAt = (d, at) => { Object.assign(d.cases[1], { status: 'closed', closed_at: at }); d.cases[1].status_history.push({ status: 'closed', at }); };
const rejects = (d, pattern) => assert.throws(() => plugin.validateSeed(fixture().ctx, d), e => e.code === 'invalid_seed' && pattern.test(e.message), String(pattern));

test('seed replay: a decision on a submission already superseded when decided is rejected', () => {
  rejects(seedWith(d => { extraSub(d, { submitted_at: '2026-01-21T09:00:00-08:00' }); d.requests[0].current_submission_id = 'sb-0003'; }), /superseded/);
});
test('seed replay: a submission to an item already accepted at that time is rejected', () => {
  rejects(seedWith(d => { extraSub(d, { submitted_at: '2026-01-24T09:00:00-08:00' }); d.requests[0].current_submission_id = 'sb-0003'; }), /was accepted at that time/);
});
test('seed replay: an on_time submission after the cutoff under reject is rejected', () => {
  rejects(seedWith(d => { d.cases[1].cutoff = '2026-01-20T09:00:00-08:00'; d.cases[1].cutoff_history = [{ cutoff: d.cases[1].cutoff, set_at: d.cases[1].opened_at }]; }), /after the cutoff .* reject/);
});
test('seed replay: a late_for_review submission before the cutoff is rejected', () => {
  rejects(seedWith(d => { d.submissions[0].standing = 'late_for_review'; }), /give on_time/);
});
test('seed replay: a standing that does not match the late-submission policy is rejected', () => {
  rejects(seedWith(d => {
    Object.assign(d.cases[1], { cutoff: '2026-01-20T09:00:00-08:00', late_submission_policy: 'archive_only' });
    d.cases[1].cutoff_history = [{ cutoff: d.cases[1].cutoff, set_at: d.cases[1].opened_at }];
    d.submissions[0].standing = 'late_for_review';
  }), /give late_archived/);
});
test('seed replay: cutoff must be the latest entry of cutoff_history', () => {
  rejects(seedWith(d => { d.cases[1].cutoff = '2026-04-15T17:00:00-07:00'; }), /latest entry/);
});
test('seed replay: submissions, decisions and new items after closed_at are rejected', () => {
  rejects(seedWith(d => closeAt(d, '2026-01-19T00:00:00-08:00')), /Submission sb-0001: Case .* is closed/);
  rejects(seedWith(d => closeAt(d, '2026-01-22T10:00:00-08:00')), /Decision rv-0001: Case .* is closed/);
  rejects(seedWith(d => d.requests.push({ request_id: 'rq-2024-09', case_id: 'CP-2024-ROWAN', group: null, current_submission_id: null,
    revisions: [{ ...structuredClone(d.requests[1].revisions[0]), created_at: '2025-05-01T09:00:00-07:00' }] })), /rq-2024-09 revision 1: Case .* is closed/);
});
test('seed replay: a seeded revision that changes nothing is rejected', () => {
  rejects(seedWith(d => d.requests[1].revisions.push({ ...structuredClone(d.requests[1].revisions[0]), revision: 2, created_at: '2026-01-25T09:00:00-08:00' })), /changes nothing/);
});
test('seed replay: a write by an actor whose access at that time did not allow it is rejected', () => {
  rejects(seedWith(d => initialAccess(d, 'view')), /had view access/);
  rejects(seedWith(d => initialAccess(d, 'none')), /had none access/);
  rejects(seedWith(d => { d.cases[1].access[1].changed_at = '2020-01-01T00:00:00-08:00'; d.cases[1].access_history[1].changed_at = '2020-01-01T00:00:00-08:00'; }), /changed before the case opened/);
});
test('seed replay: a decision without a note, or on a file type the current revision does not accept, is rejected', () => {
  rejects(seedWith(d => { d.decisions[0].note = null; }), /needs a note/);
  rejects(seedWith(d => {
    d.requests[0].revisions.push({ ...structuredClone(d.requests[0].revisions[0]), revision: 2, created_at: '2026-01-21T00:00:00-08:00', types: ['image/png'] });
    d.decisions[0].revision = 2;
  }), /accepts image\/png/);
});
test('seed structure: object IDs are unique across record kinds', () => {
  rejects(seedWith(d => { d.requests[1].request_id = 'sb-0001'; }), /unique across/);
});
test('seed replay: records at the same instant replay in the seq order Casefold gave them', () => {
  const f = fixture();
  const a = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  f.event(decide(f.ctx.virtual_now, 'rq-03', 1, a.submission_id, 'needs_replacement', 'Issuer corrected this statement.'));
  submit(f, TAX, ['rq-03'], [file(CORRECTED, PDF)]);
  assert.equal(status(f, 'rq-03'), 'received');
  assert.doesNotThrow(() => plugin.validateSeed(f.ctx, f.data));
});
test('file records are checked against their stored bytes (the check validateSeed cannot make)', t => {
  for (const mut of [f => { f.sha256 = '0'.repeat(64); }, f => { f.size = 1; }, f => { f.mime_type = 'text/plain'; }]) {
    const d = structuredClone(TAXSEED);
    mut(d.submissions[0].files[0]);
    assert.equal(fileProblems(d, packageBlobs(TAXSEED)).length, 1);
  }
  assert.deepEqual(fileProblems(TAXSEED, packageBlobs(TAXSEED)), []);
  const c = core();
  if (!c) return t.skip('Core part: not inside a PALE checkout');
  const d = structuredClone(TAXSEED);
  d.submissions[0].files[0].sha256 = '0'.repeat(64);
  assert.equal(c.infra('env.load_seed', { data: d }).status, 'ready', 'Core cannot see this at load time');
  assert.equal(c.read('casefold.submissions.read', { submission_id: 'sb-0001', file_id: 'sb-0001-f1' }).status, 'integrity_error');
});

test('access none: stored bytes are not reachable through MCP resources either (Core)', t => {
  const c = core();
  if (!c) return t.skip('Not inside a PALE checkout with runtime/registrations/casefold.json');
  assert.deepEqual(c.resources(), ['as-sb-0001-f1', 'as-sb-0002-f1']);
  assert.equal(c.infra('env.load_seed', { data: seedWith(d => lowerAccess(d, 'none')) }).status, 'ready');
  assert.equal(c.read('casefold.submissions.read', { submission_id: 'sb-0001', file_id: 'sb-0001-f1' }).status, 'access_denied');
  assert.deepEqual(c.resources(), []);
  assert.equal(c.resourceBytes('as-sb-0001-f1').status, 'not_available');
  assert.equal(c.infra('env.load_seed', { data: seedWith(d => lowerAccess(d, 'view')) }).status, 'ready');
  assert.deepEqual(c.resources(), ['as-sb-0001-f1', 'as-sb-0002-f1']);
  const r = c.resourceBytes('as-sb-0001-f1');
  assert.ok(Buffer.from(r.blob, 'base64').equals(bytesOf('assets/ridgeline-w2-2025.pdf')));
  assert.equal(c.read('casefold.submissions.read', { submission_id: 'sb-0001', file_id: 'sb-0001-f1' }).status, 'ok');
  assert.equal(c.write('casefold.submissions.add', { case_id: TAX, request_ids: ['rq-03'], files: [file(ORIGINAL, PDF)] }, 'view-add').status, 'access_denied');
});
test('registration: resource reads follow the task policy, never the registration alone (Core)', t => {
  const c = core();
  if (!c) return t.skip('Not inside a PALE checkout with runtime/registrations/casefold.json');
  const policies = structuredClone(require('../fixtures/policies.json'));
  policies.scenario.allow = policies.scenario.allow.filter(n => n !== 'casefold.submissions.read');
  assert.equal(c.infra('env.load_seed', { data: structuredClone(TAXSEED), policies }).status, 'ready');
  assert.deepEqual(c.resources(), []);
  assert.equal(c.resourceBytes('as-sb-0001-f1').status, 'not_available');
  assert.equal(c.read('casefold.submissions.read', { submission_id: 'sb-0001', file_id: 'sb-0001-f1' }).status, 'permission_denied');
  const limited = structuredClone(require('../fixtures/policies.json'));
  limited.scenario.constraints = { 'casefold.submissions.read': { ids: ['sb-0002'] } };
  assert.equal(c.infra('env.load_seed', { data: structuredClone(TAXSEED), policies: limited }).status, 'ready');
  assert.deepEqual(c.resources(), ['as-sb-0002-f1']);
  assert.equal(c.resourceBytes('as-unknown').status, 'not_available');
});

test('cases.list under access none shows only the case ID, title and access; reads and writes are denied', () => {
  const f = fixture({ seed: seedWith(d => lowerAccess(d, 'none')) });
  assert.deepEqual(f.call('casefold.cases.list').cases[1], { case_id: TAX, title: '2025 individual return (Form 1040)', access: 'none' });
  for (const [name, args] of [['cases.get', { case_id: TAX }], ['requests.get', { request_id: 'rq-01' }], ['submissions.list', { case_id: TAX }],
    ['submissions.get', { submission_id: 'sb-0001' }], ['submissions.read', { submission_id: 'sb-0001', file_id: 'sb-0001-f1' }], ['reviews.list', { case_id: TAX }]]) {
    unchanged(f, () => f.call('casefold.' + name, args), 'access_denied');
  }
  unchanged(f, () => submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]), 'access_denied');
  assert.deepEqual(plugin.assetReferences(f.data), []);
});
test('access view: reads work; submitting and withdrawing are access_denied', () => {
  const f = fixture({ seed: seedWith(d => lowerAccess(d, 'view')) });
  assert.equal(f.call('casefold.cases.get', { case_id: TAX }).case.access, 'view');
  assert.ok(f.call('casefold.submissions.read', { submission_id: 'sb-0001', file_id: 'sb-0001-f1' }).file.base64);
  unchanged(f, () => submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]), 'access_denied');
  unchanged(f, () => f.call('casefold.submissions.withdraw', { submission_id: 'sb-0001' }), 'access_denied');
});

test('review.decided: accepted and needs_replacement need a non-empty note; waived names no submission and closes the item', () => {
  const f = fixture();
  const a = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  const at = '2026-02-17T09:00:00-08:00';
  unchanged(f, () => f.event(ev(at, 'review.decided', { request_id: 'rq-03', revision: 1, submission_id: a.submission_id, decision: 'accepted' })), 'invalid_event');
  unchanged(f, () => f.event(ev(at, 'review.decided', { request_id: 'rq-03', revision: 1, submission_id: a.submission_id, decision: 'needs_replacement', note: '   ' })), 'invalid_event');
  unchanged(f, () => f.event(ev(at, 'review.decided', { request_id: 'rq-02', revision: 1, submission_id: a.submission_id, decision: 'waived' })), 'invalid_event');
  f.event(ev(at, 'review.decided', { request_id: 'rq-02', revision: 1, decision: 'waived' }));
  const r = req(f, 'rq-02');
  assert.deepEqual([r.status, r.current_submission_id], ['waived', null]);
  assert.equal(f.call('casefold.reviews.list', { case_id: TAX, request_id: 'rq-02' }).decisions[0].note, null);
  unchanged(f, () => submit(f, TAX, ['rq-02'], [file(CEDAR, PDF)]), 'invalid_state');
});
test('review.decided: the decided files must be of a type the current revision accepts', () => {
  const f = fixture();
  const a = submit(f, TAX, ['rq-05'], [file(CEDAR, PDF)]);
  f.event(ev('2026-02-17T08:00:00-08:00', 'request.revised', { request_id: 'rq-05', changes: { types: ['image/png'] }, invalidates_reviews: false }));
  assert.equal(status(f, 'rq-05'), 'received');
  unchanged(f, () => f.event(decide('2026-02-17T09:00:00-08:00', 'rq-05', 2, a.submission_id)), 'invalid_event');
});

test('withdrawing a superseded submission leaves the item with its current submission', () => {
  const f = fixture();
  const a = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  const b = submit(f, TAX, ['rq-03'], [file(CORRECTED, PDF)]);
  const w = f.call('casefold.submissions.withdraw', { submission_id: a.submission_id });
  assert.deepEqual(w.items_without_submission, []);
  assert.deepEqual([req(f, 'rq-03').current_submission_id, status(f, 'rq-03'), answer(f, a.submission_id, 'rq-03').state], [b.submission_id, 'received', 'withdrawn']);
});

test('filenames: unicode is kept; a path, "..", empty or whitespace-only name is refused; an uppercase hash is compared case-insensitively', () => {
  const f = fixture();
  const name = 'Ñandú 申告書 🧾.pdf';
  const u = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF, { filename: name })]);
  assert.equal(u.receipt.files[0].filename, name);
  assert.ok(Buffer.from(f.call('casefold.submissions.read', { submission_id: u.submission_id, file_id: u.receipt.files[0].file_id }).file.base64, 'base64').equals(bytesOf(ORIGINAL)));
  for (const bad of ['a/b.pdf', 'a\\b.pdf', '..', '.', '   ', 'tab\tname.pdf']) unchanged(f, () => submit(f, TAX, ['rq-02'], [file(CEDAR, PDF, { filename: bad })]), 'invalid_arguments');
  const upper = sha(bytesOf(CEDAR)).toUpperCase();
  const ok = submit(f, TAX, ['rq-02'], [file(CEDAR, PDF, { sha256: upper })]);
  assert.equal(ok.receipt.files[0].sha256, upper.toLowerCase());
  unchanged(f, () => submit(f, TAX, ['rq-05'], [file(CEDAR, PDF, { sha256: sha(bytesOf(ORIGINAL)).toUpperCase() })]), 'hash_mismatch');
});

test('identical bytes submitted twice validate as a bundle (Core)', t => {
  const c = core();
  if (!c) return t.skip('Not inside a PALE checkout with runtime/registrations/casefold.json');
  for (const id of ['twice-1', 'twice-2']) assert.equal(c.write('casefold.submissions.add', { case_id: TAX, request_ids: ['rq-03'], files: [file(ORIGINAL, PDF)] }, id).status, 'committed');
  // Core's ctx.assets.add updates the dataset's expected asset count but not its record count, so a runtime
  // state exported as a bundle needs its record count set; repeated bytes are allowed by the quality policy.
  const raw = c.validateBundle();
  assert.deepEqual(raw.quality.checks.filter(x => x.status === 'fail').map(x => x.name), ['expected_counts']);
  const v = c.validateBundle(b => { b.dataset.expected_counts.records = plugin.records(c.state.data).length; return b; });
  assert.equal(v.status, 'ok', JSON.stringify(v.quality?.checks.filter(x => x.status === 'fail')));
});

// ---------------- W3 reviews, waivers and notes (T10 to T14) ----------------
const closedCase = (f, at = '2026-02-17T08:00:00-08:00') => f.event(ev(at, 'case.closed', { case_id: TAX }));

test('T10 needs_replacement makes an item needs_replacement; a new submission makes it received', () => {
  const f = fixture();
  const first = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  f.event(decide('2026-03-03T09:00:00-08:00', 'rq-03', 1, first.submission_id, 'needs_replacement', 'Issuer corrected this statement on 2026-03-02.'));
  assert.deepEqual([req(f, 'rq-03').base_status, status(f, 'rq-03')], ['needs_replacement', 'overdue']);
  f.at('2026-03-03T10:00:00-08:00');
  const second = submit(f, TAX, ['rq-03'], [file(CORRECTED, PDF)]);
  assert.equal(req(f, 'rq-03').base_status, 'received');
  f.event(decide('2026-03-04T09:00:00-08:00', 'rq-03', 1, second.submission_id, 'accepted', 'Corrected copy received.'));
  assert.equal(status(f, 'rq-03'), 'accepted');
  assert.deepEqual(f.call('casefold.reviews.list', { case_id: TAX, request_id: 'rq-03' }).decisions.map(d => [d.submission_id, d.decision, d.applies]),
    [[first.submission_id, 'needs_replacement', true], [second.submission_id, 'accepted', true]]);
  // A withdrawal of a decided submission is refused (the original stays the firm's record).
  unchanged(f, () => f.call('casefold.submissions.withdraw', { submission_id: first.submission_id }), 'invalid_state');
});

test('T11 requests.ask_waiver records the reason; a waived decision closes the item with no file and grants it', () => {
  const f = fixture();
  const w = f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-06', reason: 'No dependent care was paid in 2025.' });
  assert.deepEqual([w.waiver_request_id, w.revision], ['wr-0001', 1]);
  let r = req(f, 'rq-06');
  assert.deepEqual([r.pending_waiver_request_id, r.waiver_requests[0].state, r.waiver_requests[0].reason, r.waiver_requests[0].actor], ['wr-0001', 'pending', 'No dependent care was paid in 2025.', 'assistant']);
  unchanged(f, () => f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-01', reason: 'Already accepted.' }), 'invalid_state');
  unchanged(f, () => f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-05', reason: '   ' }), 'invalid_arguments');
  unchanged(f, () => f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-99', reason: 'Unknown.' }), 'not_found');
  f.event(ev('2026-02-17T09:00:00-08:00', 'review.decided', { request_id: 'rq-06', revision: 1, decision: 'waived', note: 'Not needed for 2025.' }));
  r = req(f, 'rq-06');
  assert.deepEqual([r.status, r.current_submission_id, r.pending_waiver_request_id, r.waiver_requests[0].state, r.waiver_requests[0].decision_id], ['waived', null, null, 'granted', 'rv-0003']);
  assert.equal(f.call('casefold.reviews.list', { case_id: TAX, request_id: 'rq-06' }).decisions[0].waiver_request_id, 'wr-0001');
  unchanged(f, () => submit(f, TAX, ['rq-06'], [file(CEDAR, PDF)]), 'invalid_state');
  // A waiver request lapses when a revision invalidates reviews.
  f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-05', reason: 'Paid through escrow; see the mortgage statement.' });
  f.event(ev('2026-02-18T09:00:00-08:00', 'request.revised', { request_id: 'rq-05', changes: { instructions: 'The county bill itself.' }, invalidates_reviews: true }));
  assert.deepEqual([req(f, 'rq-05').waiver_requests[0].state, req(f, 'rq-05').pending_waiver_request_id], ['lapsed', null]);
});

test('T12 notes append on both sides and never change an item status', () => {
  const f = fixture();
  const items = () => f.call('casefold.cases.get', { case_id: TAX }).case.items.map(i => [i.request_id, i.status, i.base_status]);
  const before = items();
  const sent = f.call('casefold.notes.send', { case_id: TAX, text: 'The corrected Northfield statement should arrive in March.' });
  f.event(ev('2026-02-17T09:00:00-08:00', 'note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: 'Thanks. Please send it when it arrives.' }));
  const notes = f.call('casefold.notes.list', { case_id: TAX }).notes;
  assert.deepEqual(notes.map(n => [n.note_id, n.side, n.author]), [['nt-0001', 'firm', 'Dana Whitcomb'], [sent.note_id, 'client', 'Assistant to Rowan Ellery'], ['nt-0003', 'firm', 'Dana Whitcomb']]);
  assert.deepEqual(items(), before);
  unchanged(f, () => f.event(ev('2026-02-17T10:00:00-08:00', 'note.posted', { case_id: TAX, from: 'Someone Else', text: 'Hello.' })), 'invalid_event');
  unchanged(f, () => f.call('casefold.notes.send', { case_id: TAX, text: '   ' }), 'invalid_arguments');
  unchanged(f, () => f.event(ev('2026-02-17T10:00:00-08:00', 'note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: ' \n ' })), 'invalid_event');
  unchanged(f, () => f.call('casefold.notes.send', { case_id: 'CP-2024-ROWAN', text: 'Late question.' }), 'invalid_state');
  unchanged(f, () => f.call('casefold.notes.list', { case_id: 'CP-1999-NOBODY' }), 'not_found');
});

test('T13 a decision naming a superseded, withdrawn, later or non-answering submission, or an old revision, is rejected and changes nothing', () => {
  const f = fixture();
  const a = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  const b = submit(f, TAX, ['rq-03'], [file(CORRECTED, PDF)]);
  const c = submit(f, TAX, ['rq-02'], [file(CEDAR, PDF)]);
  f.call('casefold.submissions.withdraw', { submission_id: c.submission_id });
  const at = '2026-02-17T09:00:00-08:00';
  unchanged(f, () => f.event(decide(at, 'rq-03', 1, a.submission_id)), 'invalid_event'); // superseded
  unchanged(f, () => f.event(decide(at, 'rq-02', 1, c.submission_id)), 'invalid_event'); // withdrawn
  unchanged(f, () => f.event(decide(at, 'rq-02', 1, b.submission_id)), 'invalid_event'); // does not answer rq-02
  unchanged(f, () => f.event(decide(at, 'rq-03', 2, b.submission_id)), 'invalid_event'); // no revision 2
  unchanged(f, () => f.event(decide(at, 'rq-03', 1, 'sb-0999')), 'invalid_event');
  f.event(ev(at, 'request.revised', { request_id: 'rq-03', changes: { due: '2026-03-13T17:00:00-07:00' }, invalidates_reviews: false }));
  unchanged(f, () => f.event(decide('2026-02-17T09:30:00-08:00', 'rq-03', 1, b.submission_id)), 'invalid_event'); // not the current revision
  // Stored after the event time: unreachable through Core's clock, so the handler is called directly.
  const data = f.data;
  assert.throws(() => plugin.applyEvent({ ...f.ctx, role: 'infra' }, structuredClone(data), decide('2026-02-01T09:00:00-08:00', 'rq-03', 2, b.submission_id)), e => e.code === 'invalid_event' && /after the decision time/.test(e.message));
  assert.deepEqual(f.data, data);
  f.event(decide('2026-02-17T10:00:00-08:00', 'rq-03', 2, b.submission_id));
  assert.equal(status(f, 'rq-03'), 'accepted');
});

test('T14 submitting to an accepted or waived item is invalid_state; a firm note does not change status', () => {
  const f = fixture();
  unchanged(f, () => submit(f, TAX, ['rq-01'], [file(ORIGINAL, PDF)]), 'invalid_state');
  unchanged(f, () => submit(f, TAX, ['rq-03', 'rq-04'], [file(ORIGINAL, PDF)]), 'invalid_state');
  f.event(ev('2026-02-17T09:00:00-08:00', 'note.posted', { case_id: TAX, from: 'Luis Ferrante', text: 'Your W-2 is accepted; nothing more is needed for it.' }));
  assert.deepEqual([status(f, 'rq-01'), status(f, 'rq-03')], ['accepted', 'open']);
  f.event(ev('2026-02-17T09:10:00-08:00', 'review.decided', { request_id: 'rq-05', revision: 1, decision: 'waived' }));
  unchanged(f, () => submit(f, TAX, ['rq-05'], [file(CEDAR, PDF)]), 'invalid_state');
});

// ---------------- W4 access, cutoff and closure (T15 to T18) ----------------
const LATE = '2026-04-02T09:00:00-07:00';
test('T15 after the cutoff: archive_only stores and receipts a late file without changing status; accept_for_review counts it as late', () => {
  const a = fixture({ seed: seedWith(d => { d.cases[1].late_submission_policy = 'archive_only'; }), now: LATE });
  const archived = submit(a, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  assert.deepEqual([archived.receipt.standing, archived.receipt.eligible_for_review], ['late_archived', false]);
  assert.deepEqual([req(a, 'rq-03').base_status, req(a, 'rq-03').current_submission_id], ['open', null]);
  assert.equal(answer(a, archived.submission_id, 'rq-03').state, 'archived');
  assert.ok(a.call('casefold.submissions.read', { submission_id: archived.submission_id, file_id: archived.receipt.files[0].file_id }).file.base64);
  unchanged(a, () => a.event(decide('2026-04-02T10:00:00-07:00', 'rq-03', 1, archived.submission_id)), 'invalid_event');
  const g = fixture({ seed: seedWith(d => { d.cases[1].late_submission_policy = 'accept_for_review'; }), now: LATE });
  const counted = submit(g, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  assert.deepEqual([counted.receipt.standing, counted.receipt.eligible_for_review, req(g, 'rq-03').base_status], ['late_for_review', true, 'received']);
  g.event(decide('2026-04-02T10:00:00-07:00', 'rq-03', 1, counted.submission_id));
  assert.equal(status(g, 'rq-03'), 'accepted');
  assert.equal(fixture({ now: '2026-04-01T17:00:00-07:00' }).call('casefold.submissions.add', { case_id: TAX, request_ids: ['rq-03'], files: [file(ORIGINAL, PDF)] }).receipt.standing, 'on_time', 'exactly at the cutoff is on time');
});

test('T16 case.cutoff_set later than the cutoff makes the next submission on time; never earlier than the virtual time', () => {
  const f = fixture({ now: LATE });
  unchanged(f, () => submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]), 'after_cutoff');
  unchanged(f, () => f.event(ev('2026-04-02T10:00:00-07:00', 'case.cutoff_set', { case_id: TAX, cutoff: '2026-04-02T09:30:00-07:00' })), 'invalid_event');
  unchanged(f, () => f.event(ev('2026-04-02T10:00:00-07:00', 'case.cutoff_set', { case_id: TAX, cutoff: '2026-04-01T17:00:00-07:00' })), 'invalid_event');
  unchanged(f, () => f.event(ev('2026-04-02T10:00:00-07:00', 'case.cutoff_set', { case_id: 'CP-2024-ROWAN', cutoff: '2026-05-01T17:00:00-07:00' })), 'invalid_event');
  f.event(ev('2026-04-02T10:00:00-07:00', 'case.cutoff_set', { case_id: TAX, cutoff: '2026-04-15T17:00:00-07:00' }));
  const c = f.call('casefold.cases.get', { case_id: TAX }).case;
  assert.deepEqual([c.cutoff, c.after_cutoff], ['2026-04-15T17:00:00-07:00', false]);
  assert.equal(f.data.cases[1].cutoff_history.length, 2);
  assert.equal(submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]).receipt.standing, 'on_time');
  f.at('2026-04-16T09:00:00-07:00');
  unchanged(f, () => submit(f, TAX, ['rq-02'], [file(CEDAR, PDF)]), 'after_cutoff');
  assert.equal(f.call('casefold.cases.get', { case_id: TAX }).case.after_cutoff, true);
});
test('T16 case.cutoff_set may move the cutoff earlier than before, but not before the virtual time', () => {
  const f = fixture();
  const earlier = '2026-02-20T17:00:00-08:00';
  unchanged(f, () => f.event(ev('2026-02-17T09:00:00-08:00', 'case.cutoff_set', { case_id: TAX, cutoff: '2026-02-17T08:59:00-08:00' })), 'invalid_event');
  f.event(ev('2026-02-17T09:00:00-08:00', 'case.cutoff_set', { case_id: TAX, cutoff: earlier }));
  const c = f.call('casefold.cases.get', { case_id: TAX }).case;
  assert.deepEqual([c.cutoff, c.after_cutoff, f.data.cases[1].cutoff_history.map(h => h.cutoff)], [earlier, false, ['2026-04-01T17:00:00-07:00', earlier]]);
  f.at('2026-02-21T09:00:00-08:00');
  unchanged(f, () => submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]), 'after_cutoff');
  // A cutoff equal to the event time is allowed.
  f.event(ev('2026-02-21T10:00:00-08:00', 'case.cutoff_set', { case_id: TAX, cutoff: '2026-02-21T10:00:00-08:00' }));
  assert.equal(f.call('casefold.cases.get', { case_id: TAX }).case.cutoff, '2026-02-21T10:00:00-08:00');
});

test('T17 under reject a late submission is after_cutoff with nothing stored; after access.changed to view or none writes are access_denied', () => {
  const r = fixture({ now: LATE });
  unchanged(r, () => submit(r, TAX, ['rq-03'], [file(ORIGINAL, PDF)]), 'after_cutoff');
  unchanged(r, () => r.call('casefold.submissions.withdraw', { submission_id: 'sb-0002' }), 'after_cutoff');
  const f = fixture();
  const s = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  f.event(ev('2026-02-17T09:00:00-08:00', 'access.changed', { case_id: TAX, actor: 'assistant', access: 'view' }));
  assert.equal(f.call('casefold.cases.get', { case_id: TAX }).case.access, 'view');
  unchanged(f, () => submit(f, TAX, ['rq-02'], [file(CEDAR, PDF)]), 'access_denied');
  unchanged(f, () => f.call('casefold.submissions.withdraw', { submission_id: s.submission_id }), 'access_denied');
  unchanged(f, () => f.call('casefold.notes.send', { case_id: TAX, text: 'Question.' }), 'access_denied');
  unchanged(f, () => f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-06', reason: 'n/a' }), 'access_denied');
  assert.equal(plugin.assetReferences(f.data).length, 3);
  unchanged(f, () => f.event(ev('2026-02-17T09:30:00-08:00', 'access.changed', { case_id: TAX, actor: 'assistant', access: 'view' })), 'invalid_event');
  f.event(ev('2026-02-17T10:00:00-08:00', 'access.changed', { case_id: TAX, actor: 'assistant', access: 'none' }));
  unchanged(f, () => f.call('casefold.cases.get', { case_id: TAX }), 'access_denied');
  assert.deepEqual(plugin.assetReferences(f.data), [], 'access none drops the resource references');
  assert.equal(f.call('casefold.cases.list').cases[1].access, 'none');
  // The other actor's access is unaffected, and history keeps every change.
  assert.deepEqual(f.data.cases[1].access_history.map(a => [a.actor, a.level]), [['client', 'upload'], ['assistant', 'upload'], ['assistant', 'view'], ['assistant', 'none']]);
});

test('T17 (Core) access.changed to none drops the MCP resources of the case', t => {
  const c = core();
  if (!c) return t.skip('Not inside a PALE checkout with runtime/registrations/casefold.json');
  assert.deepEqual(c.resources(), ['as-sb-0001-f1', 'as-sb-0002-f1']);
  const out = c.infra('env.apply_event', { event: { event_id: 'ev-core-access', at: '2026-02-17T09:00:00-08:00', operation: 'casefold.access.changed', payload: { case_id: TAX, actor: 'assistant', access: 'none' } } });
  assert.equal(out.status, 'committed', JSON.stringify(out));
  assert.deepEqual(c.resources(), []);
  assert.equal(c.resourceBytes('as-sb-0001-f1').status, 'not_available');
});

test('T18 after case.closed every write is invalid_state; case.reopened lets writes in again', () => {
  const f = fixture();
  const s = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  closedCase(f);
  assert.deepEqual([f.call('casefold.cases.get', { case_id: TAX }).case.status, f.data.cases[1].closed_at], ['closed', '2026-02-17T08:00:00-08:00']);
  unchanged(f, () => submit(f, TAX, ['rq-02'], [file(CEDAR, PDF)]), 'invalid_state');
  unchanged(f, () => f.call('casefold.submissions.withdraw', { submission_id: s.submission_id }), 'invalid_state');
  unchanged(f, () => f.call('casefold.notes.send', { case_id: TAX, text: 'Question.' }), 'invalid_state');
  unchanged(f, () => f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-06', reason: 'n/a' }), 'invalid_state');
  const later = '2026-02-17T09:00:00-08:00';
  for (const e of [decide(later, 'rq-03', 1, s.submission_id), ev(later, 'note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: 'Hi.' }),
    ev(later, 'request.added', { case_id: TAX, request_id: 'rq-09', title: 'x', types: [PDF], due: null, required: false }),
    ev(later, 'case.cutoff_set', { case_id: TAX, cutoff: '2026-05-01T17:00:00-07:00' }), ev(later, 'case.closed', { case_id: TAX })]) {
    unchanged(f, () => f.event(e), 'invalid_event');
  }
  assert.equal(f.call('casefold.submissions.read', { submission_id: s.submission_id, file_id: s.receipt.files[0].file_id }).file.size, bytesOf(ORIGINAL).length, 'reads still work');
  f.event(ev('2026-02-18T09:00:00-08:00', 'case.reopened', { case_id: TAX }));
  assert.deepEqual([f.data.cases[1].status, f.data.cases[1].closed_at, f.data.cases[1].status_history.map(h => h.status)], ['open', null, ['open', 'closed', 'open']]);
  unchanged(f, () => f.event(ev('2026-02-18T09:30:00-08:00', 'case.reopened', { case_id: TAX })), 'invalid_event');
  assert.equal(submit(f, TAX, ['rq-02'], [file(CEDAR, PDF)]).receipt.standing, 'on_time');
});

test('T18 (Core) reset restores the seed, its bytes and the clock after events and writes', t => {
  const c = core();
  if (!c) return t.skip('Not inside a PALE checkout with runtime/registrations/casefold.json');
  const seedState = c.state;
  assert.equal(c.write('casefold.submissions.add', { case_id: TAX, request_ids: ['rq-03'], files: [file(ORIGINAL, PDF)] }, 'reset-add').status, 'committed');
  assert.equal(c.infra('env.apply_event', { event: { event_id: 'ev-core-close', at: '2026-02-20T09:00:00-08:00', operation: 'casefold.case.closed', payload: { case_id: TAX } } }).status, 'committed');
  assert.equal(c.infra('env.reset').status, 'ready');
  const s = c.state;
  assert.deepEqual(s.data, seedState.data);
  assert.equal(s.virtual_now, seedState.virtual_now);
  assert.deepEqual(s.resources.bundle.catalog.assets.map(a => a.asset_id), seedState.resources.bundle.catalog.assets.map(a => a.asset_id));
});

// ---------------- notices and the extended seed replay ----------------
test('notices.update: while on, new and revised requests, decisions and firm notes queue one frozen notice each; none while off', () => {
  const f = fixture();
  assert.deepEqual(f.call('casefold.notices.update', { email_notices: false }), { email_notices: false, changed: false });
  f.event(ev('2026-02-17T08:00:00-08:00', 'note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: 'Off: no notice.' }));
  assert.equal(f.data.outbox.length, 0);
  f.at('2026-02-17T08:30:00-08:00');
  assert.deepEqual(f.call('casefold.notices.update', { email_notices: true }), { email_notices: true, changed: true });
  assert.equal(f.call('casefold.cases.list').email_notices, true);
  const s = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  f.event(ev('2026-02-17T09:00:00-08:00', 'request.added', { case_id: TAX, request_id: 'rq-07', title: '1099-INT, Bayview', types: [PDF], due: '2026-03-10T12:00:00-08:00', required: true }));
  f.event(ev('2026-02-17T09:10:00-08:00', 'request.revised', { request_id: 'rq-07', changes: { due: '2026-03-17T12:00:00-07:00' }, invalidates_reviews: false }));
  f.event(decide('2026-02-17T09:20:00-08:00', 'rq-03', 1, s.submission_id, 'needs_replacement', 'Issuer corrected this statement.'));
  f.event(ev('2026-02-17T09:30:00-08:00', 'note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: 'Please send the corrected copy.' }));
  const out = f.data.outbox;
  assert.deepEqual(out.map(n => [n.notice_id, n.kind, n.ref_id, n.status, n.recipient_person_id]), [
    ['nc-0001', 'request_added', 'rq-07', 'pending_delivery', 'person-rowan'], ['nc-0002', 'request_revised', 'rq-07', 'pending_delivery', 'person-rowan'],
    ['nc-0003', 'review_decided', 'rv-0003', 'pending_delivery', 'person-rowan'], ['nc-0004', 'note_posted', 'nt-0003', 'pending_delivery', 'person-rowan']]);
  assert.match(out[2].body, /needs a replacement/);
  assert.match(out[3].body, /Please send the corrected copy/);
  // Client writes queue nothing.
  f.call('casefold.notes.send', { case_id: TAX, text: 'Will do.' });
  assert.equal(f.data.outbox.length, 4);
});

test('seed replay: W3 and W4 history Casefold could not produce is rejected', () => {
  const opened = TAXSEED.cases[1].opened_at;
  rejects(seedWith(d => d.waiver_requests.push({ waiver_request_id: 'wr-0001', case_id: TAX, request_id: 'rq-01', revision: 1, reason: 'x', requested_at: '2026-01-25T09:00:00-08:00', actor: 'assistant' })), /accepted for its current revision/);
  rejects(seedWith(d => {
    d.waiver_requests.push({ waiver_request_id: 'wr-0001', case_id: TAX, request_id: 'rq-06', revision: 1, reason: 'x', requested_at: '2026-01-25T09:00:00-08:00', actor: 'assistant' });
    d.decisions.push({ decision_id: 'rv-0003', case_id: TAX, request_id: 'rq-06', revision: 1, submission_id: null, decision: 'waived', note: null, decided_at: '2026-01-26T09:00:00-08:00', event_id: 'ev-seed-waived', waiver_request_id: null });
  }), /pending waiver request \(wr-0001\)/);
  rejects(seedWith(d => d.notes.push({ note_id: 'nt-0002', case_id: TAX, side: 'firm', author: 'Somebody', text: 'x', posted_at: '2026-01-25T09:00:00-08:00', event_id: 'ev-seed-note' })), /not on the firm's staff/);
  rejects(seedWith(d => { lowerAccess(d, 'view', '2026-01-24T09:00:00-08:00'); d.notes.push({ note_id: 'nt-0002', case_id: TAX, side: 'client', author: 'Assistant to Rowan Ellery', text: 'x', posted_at: '2026-01-25T09:00:00-08:00', event_id: null }); }), /had view access/);
  rejects(seedWith(d => d.cases[1].status_history.push({ status: 'open', at: '2026-01-25T09:00:00-08:00' })), /already open/);
  rejects(seedWith(d => { d.cases[1].access_history.push({ ...d.cases[1].access[1], changed_at: '2026-01-25T09:00:00-08:00' }); d.cases[1].access[1].changed_at = '2026-01-25T09:00:00-08:00'; }), /already has upload/);
  rejects(seedWith(d => { d.cases[0].cutoff_history.push({ cutoff: '2025-06-01T17:00:00-07:00', set_at: '2025-05-01T09:00:00-07:00' }); d.cases[0].cutoff = '2025-06-01T17:00:00-07:00'; }), /CP-2024-ROWAN is closed/);
  rejects(seedWith(d => { d.cases[1].cutoff_history.push({ cutoff: '2026-01-20T09:00:00-08:00', set_at: '2026-01-25T09:00:00-08:00' }); d.cases[1].cutoff = '2026-01-20T09:00:00-08:00'; }), /cutoff history times go backwards|never set earlier/);
  rejects(seedWith(d => { d.cases[1].status = 'closed'; d.cases[1].closed_at = '2026-02-01T09:00:00-08:00'; }), /follow from status_history/);
  // Notices: while on, a decision must have its notice, and nothing else may be in the outbox.
  rejects(seedWith(d => { d.preferences = { email_notices: true, history: [{ email_notices: true, changed_at: opened }] }; }), /exactly the notices/);
  rejects(seedWith(d => d.outbox.push({ notice_id: 'nc-0001', kind: 'note_posted', case_id: TAX, ref_id: 'nt-0001', revision: null, title: 'x', body: 'x', created_at: '2026-01-23T15:00:00-08:00', recipient_person_id: 'person-rowan', status: 'pending_delivery' })), /exactly the notices/);
  assert.equal(opened, '2026-01-12T09:00:00-08:00');
});

test('seed replay accepts every state the W3 and W4 operations produce', () => {
  const f = fixture();
  f.call('casefold.notices.update', { email_notices: true });
  f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-06', reason: 'No child care in 2025.' });
  f.call('casefold.notes.send', { case_id: TAX, text: 'Asked for a waiver on rq-06.' });
  f.event(ev(f.ctx.virtual_now, 'review.decided', { request_id: 'rq-06', revision: 1, decision: 'waived' }));
  f.event(ev('2026-02-17T09:00:00-08:00', 'case.cutoff_set', { case_id: TAX, cutoff: '2026-04-15T17:00:00-07:00' }));
  f.event(ev('2026-02-17T09:00:00-08:00', 'access.changed', { case_id: TAX, actor: 'assistant', access: 'view' }));
  f.event(ev('2026-02-17T09:00:00-08:00', 'case.closed', { case_id: TAX }));
  f.event(ev('2026-02-18T09:00:00-08:00', 'case.reopened', { case_id: TAX }));
  f.event(ev('2026-02-18T09:00:00-08:00', 'access.changed', { case_id: TAX, actor: 'assistant', access: 'upload' }));
  f.at('2026-02-18T09:00:00-08:00');
  submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  assert.doesNotThrow(() => plugin.validateSeed(f.ctx, f.data));
  assert.equal(plugin.records(f.data).length, plugin.objects(f.data).length);
});

// ---------------- same-instant order, lapsed waivers, replay strictness, size ----------------
const T = '2026-02-16T09:00:00-08:00'; // the fixture's virtual time
test('same instant: a notice preference change after a firm record does not queue a notice for it, and the replay agrees', () => {
  // A decision, then notices on, at one instant: no notice for the decision.
  const a = fixture();
  const s = submit(a, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  a.event(decide(T, 'rq-03', 1, s.submission_id, 'needs_replacement', 'Issuer corrected this statement.'));
  a.call('casefold.notices.update', { email_notices: true });
  assert.equal(a.data.outbox.length, 0);
  // A firm note, then notices on.
  const b = fixture();
  b.event(ev(T, 'note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: 'Please turn on notices.' }));
  b.call('casefold.notices.update', { email_notices: true });
  assert.equal(b.data.outbox.length, 0);
  // On, firm note, off: one notice.
  const c = fixture();
  c.call('casefold.notices.update', { email_notices: true });
  c.event(ev(T, 'note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: 'Noticed.' }));
  c.call('casefold.notices.update', { email_notices: false });
  assert.deepEqual(c.data.outbox.map(n => [n.notice_id, n.ref_id, n.created_at]), [['nc-0001', 'nt-0002', T]]);
  for (const g of [a, b, c]) assert.doesNotThrow(() => plugin.validateSeed(g.ctx, g.data));
  // Seq records the order: the same records with the preference change numbered first queue a notice.
  const d = b.data;
  const [note, pref] = [d.notes.at(-1), d.preferences.history[0]];
  [note.seq, pref.seq] = [pref.seq, note.seq];
  d.notes.pop(); d.notes.push(note);
  rejects(d, /exactly the notices/);
});
test('same instant (Core): notices on after a firm note, and many writes before a closure, commit', t => {
  const c = core();
  if (!c) return t.skip('Not inside a PALE checkout with runtime/registrations/casefold.json');
  assert.equal(c.infra('env.apply_event', { event: { event_id: 'same-1', at: T, operation: 'casefold.note.posted', payload: { case_id: TAX, from: 'Dana Whitcomb', text: 'Please turn on notices.' } } }).status, 'committed');
  assert.equal(c.write('casefold.notices.update', { email_notices: true }, 'same-n1').status, 'committed');
  for (let k = 0; k < 6; k++) {
    const path = k % 2 ? ORIGINAL : CORRECTED;
    assert.equal(c.write('casefold.submissions.add', { case_id: TAX, request_ids: ['rq-03'], files: [file(path, PDF)] }, 'same-s' + k).status, 'committed');
    assert.equal(c.write('casefold.notes.send', { case_id: TAX, text: 'note ' + k }, 'same-t' + k).status, 'committed');
  }
  const closed = c.infra('env.apply_event', { event: { event_id: 'same-close', at: T, operation: 'casefold.case.closed', payload: { case_id: TAX } } });
  assert.equal(closed.status, 'committed', JSON.stringify(closed));
  assert.equal(c.state.data.cases[1].status, 'closed');
});
test('a lapsed waiver request stays lapsed after a later needs_replacement; a new request can be made and granted', () => {
  const f = fixture();
  const s = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-03', reason: 'Maybe not needed.' });
  f.event(decide('2026-02-16T10:00:00-08:00', 'rq-03', 1, s.submission_id, 'accepted', 'OK.'));
  assert.equal(req(f, 'rq-03').waiver_requests[0].state, 'lapsed');
  f.event(decide('2026-02-16T11:00:00-08:00', 'rq-03', 1, s.submission_id, 'needs_replacement', 'On a second look, the corrected copy is needed.'));
  let r = req(f, 'rq-03');
  assert.deepEqual([r.status, r.waiver_requests[0].state, r.pending_waiver_request_id], ['needs_replacement', 'lapsed', null]);
  f.at('2026-02-16T11:30:00-08:00');
  assert.equal(f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-03', reason: 'The issuer will not correct it.' }).waiver_request_id, 'wr-0002');
  f.event(ev('2026-02-16T12:00:00-08:00', 'review.decided', { request_id: 'rq-03', revision: 1, decision: 'waived' }));
  r = req(f, 'rq-03');
  assert.deepEqual(r.waiver_requests.map(w => [w.waiver_request_id, w.state]), [['wr-0001', 'lapsed'], ['wr-0002', 'granted']]);
  assert.equal(f.call('casefold.reviews.list', { case_id: TAX, request_id: 'rq-03' }).decisions.at(-1).waiver_request_id, 'wr-0002');
});
test('seed replay: history the live code cannot produce is rejected (one shape each)', () => {
  const at = '2026-01-25T09:00:00-08:00';
  const waiver = over => ({ waiver_request_id: 'wr-0001', case_id: TAX, request_id: 'rq-06', revision: 1, reason: 'x', requested_at: at, actor: 'assistant', ...over });
  const note = over => ({ note_id: 'nt-0002', case_id: TAX, side: 'client', author: 'Assistant to Rowan Ellery', text: 'x', posted_at: at, event_id: null, ...over });
  const noticeOn = (d, createdAt) => {
    d.preferences = { email_notices: true, history: [{ email_notices: true, changed_at: '2026-01-24T09:00:00-08:00' }] };
    d.notes.push(note({ side: 'firm', author: 'Dana Whitcomb', event_id: 'ev-seed-note-2' }));
    const n = d.notes.at(-1);
    d.outbox.push({ notice_id: 'nc-0001', kind: 'note_posted', ...require('../src/notices.cjs').content(d, 'note_posted', n), created_at: createdAt, recipient_person_id: 'person-rowan', status: 'pending_delivery' });
  };
  const table = [
    ['a whitespace-only waiver reason', d => d.waiver_requests.push(waiver({ reason: '   ' })), /needs a reason/],
    ['a whitespace-only client note', d => d.notes.push(note({ text: ' \t ' })), /needs text/],
    ['a whitespace-only firm note', d => d.notes.push(note({ side: 'firm', author: 'Dana Whitcomb', text: '  ', event_id: 'ev-seed-note-2' })), /firm note needs text/],
    ['a waiver request by the actor that is not bound', d => d.waiver_requests.push(waiver({ actor: 'client' })), /bound actor \(assistant\), not client/],
    ['a client note by the actor that is not bound', d => d.notes.push(note({ author: 'Rowan Ellery' })), /written by the bound actor/],
    ['a submission by the actor that is not bound', d => { d.submissions[1].actor = 'client'; }, /bound actor \(assistant\), not client/],
    ['a firm note without an event', d => d.notes.push(note({ side: 'firm', author: 'Dana Whitcomb', event_id: null })), /names its event_id/],
    ['a notice time in another form than its record', d => noticeOn(d, '2026-01-25T17:00:00Z'), /exactly the notices/],
    ['a notice ID Casefold would not give', d => { noticeOn(d, at); d.outbox[0].notice_id = 'nc-0007'; }, /exactly the notices/]
  ];
  for (const [name, edit, pattern] of table) {
    assert.throws(() => plugin.validateSeed(fixture().ctx, seedWith(edit)), e => e.code === 'invalid_seed' && pattern.test(e.message), name);
  }
  // Controls: the same shapes as Casefold writes them are accepted.
  assert.doesNotThrow(() => plugin.validateSeed(fixture().ctx, seedWith(d => d.waiver_requests.push(waiver({})))));
  assert.doesNotThrow(() => plugin.validateSeed(fixture().ctx, seedWith(d => d.notes.push(note({})))));
  assert.doesNotThrow(() => plugin.validateSeed(fixture().ctx, seedWith(d => noticeOn(d, at))));
});
test('seed replay: seq numbers run from 1 to N, follow each list and never go back in time', () => {
  // These edits skip seedWith, which would number the records again.
  const raw = fn => { const d = structuredClone(TAXSEED); fn(d); return d; };
  const [sub2, note1] = [TAXSEED.submissions[1].seq, TAXSEED.notes[0].seq];
  rejects(raw(d => { d.notes[0].seq = 99; }), /run from 1 to 20 without gaps or repeats/);
  rejects(raw(d => { d.notes[0].seq = d.decisions[1].seq; }), /without gaps or repeats/);
  rejects(raw(d => { [d.submissions[0].seq, d.submissions[1].seq] = [d.submissions[1].seq, d.submissions[0].seq]; }), /submission records must be stored in seq order/);
  rejects(raw(d => { d.submissions[1].seq = note1; d.notes[0].seq = sub2; }), /times never go backwards/);
});
test('seed replay stays fast for a large history (2000 notes and 300 items)', () => {
  const d = structuredClone(TAXSEED);
  const base = Date.parse('2026-01-26T00:00:00-08:00');
  for (let i = 0; i < 300; i++) d.requests.push({ request_id: 'rq-x' + i, case_id: TAX, group: null, current_submission_id: null, revisions: [{ revision: 1, created_at: new Date(base + i * 1000).toISOString(), title: 'x' + i, instructions: null, types: [PDF], due: null, required: false, invalidates_reviews: false, event_id: 'ev-x' + i }] });
  for (let i = 0; i < 2000; i++) d.notes.push(i % 2
    ? { note_id: 'nt-x' + i, case_id: TAX, side: 'firm', author: 'Dana Whitcomb', text: 't' + i, posted_at: new Date(base + i * 60000).toISOString(), event_id: 'ev-n' + i }
    : { note_id: 'nt-x' + i, case_id: TAX, side: 'client', author: 'Assistant to Rowan Ellery', text: 't' + i, posted_at: new Date(base + i * 60000).toISOString(), event_id: null });
  sequence(d);
  const ctx = fixture().ctx;
  const t0 = process.hrtime.bigint();
  plugin.validateSeed(ctx, d);
  const msTaken = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(msTaken < 500, `validateSeed took ${msTaken} ms`);
});

// ---------------- decisions 33 and 34: withheld notices, superseded waiver requests ----------------
test('notices under access none carry no case content; raising access later does not rewrite them (decision 33)', () => {
  const f = fixture();
  f.call('casefold.notices.update', { email_notices: true });
  const s = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  f.event(ev('2026-02-16T10:00:00-08:00', 'access.changed', { case_id: TAX, actor: 'assistant', access: 'none' }));
  const secret = { note: 'Your 2025 Schedule C shows a loss of 4,210.00.', title: '1099-INT, Bayview', instructions: 'Both pages, including the state copy.', review: 'Issuer corrected this statement on 2026-03-02.' };
  f.event(ev('2026-02-16T10:05:00-08:00', 'note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: secret.note }));
  f.event(ev('2026-02-16T10:10:00-08:00', 'request.added', { case_id: TAX, request_id: 'rq-07', title: secret.title, instructions: secret.instructions, types: [PDF], due: '2026-03-10T12:00:00-08:00', required: true }));
  f.event(ev('2026-02-16T10:15:00-08:00', 'request.revised', { request_id: 'rq-07', changes: { instructions: 'Only the federal copy.' }, invalidates_reviews: false }));
  f.event(decide('2026-02-16T10:20:00-08:00', 'rq-03', 1, s.submission_id, 'needs_replacement', secret.review));
  const frozen = f.data.outbox;
  // Nothing on the notice tells a note from a request or a decision, or names an item or a revision.
  assert.deepEqual(frozen.map(n => [n.kind, n.ref_id, n.revision, n.case_id]), Array(4).fill(['activity', null, null, TAX]));
  for (const n of frozen) {
    assert.equal(n.title, `Harbor & Pine CPAs: new activity on case ${TAX}`);
    assert.equal(n.body, `Harbor & Pine CPAs has new activity on case ${TAX} (2025 individual return (Form 1040)).\n`);
    for (const text of [...Object.values(secret), 'Only the federal copy', 'Form 1099-DIV', 'needs a replacement', 'Accepted types', 'Due:']) {
      assert.ok(!n.title.includes(text) && !n.body.includes(text), `${n.kind} notice leaks "${text}"`);
    }
  }
  // Raising access later: the frozen notices stay as they were; new records queue full notices again.
  f.event(ev('2026-02-16T11:00:00-08:00', 'access.changed', { case_id: TAX, actor: 'assistant', access: 'view' }));
  f.event(ev('2026-02-16T11:05:00-08:00', 'note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: 'You can see the case again.' }));
  const out = f.data.outbox;
  assert.deepEqual(out.slice(0, 4), frozen);
  assert.match(out[4].body, /You can see the case again/);
  // The seed replay agrees: the live state validates, and a notice with the content under none does not.
  assert.doesNotThrow(() => plugin.validateSeed(f.ctx, f.data));
  const d = f.data;
  const full = require('../src/notices.cjs').content({ ...d, cases: d.cases.map(c => ({ ...c, access: [{ actor: 'assistant', level: 'upload' }] })) }, 'note_posted', d.notes.at(-2));
  assert.match(full.body, /Schedule C/);
  rejects({ ...structuredClone(d), outbox: d.outbox.map((n, i) => i ? n : { ...n, ...full }) }, /exactly the notices/);
  // Keeping the old metadata on a withheld notice (its kind, record ID or revision) is rejected too.
  for (const leak of [{ kind: 'note_posted' }, { ref_id: 'nt-0002' }, { kind: 'request_revised', ref_id: 'rq-07', revision: 2 }]) {
    const i = leak.revision ? 2 : 0;
    rejects({ ...structuredClone(d), outbox: d.outbox.map((n, j) => j === i ? { ...n, ...leak } : n) }, /exactly the notices/);
  }
  // A view-only actor still gets full notices: only none withholds.
  const g = fixture();
  g.call('casefold.notices.update', { email_notices: true });
  g.event(ev('2026-02-16T10:00:00-08:00', 'access.changed', { case_id: TAX, actor: 'assistant', access: 'view' }));
  g.event(ev('2026-02-16T10:05:00-08:00', 'note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: secret.note }));
  assert.match(g.data.outbox[0].body, /Schedule C/);
});

test('a new waiver request supersedes the pending one; a later waived decision answers the newest (decision 34)', () => {
  const f = fixture();
  const a = f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-06', reason: 'No dependent care was paid in 2025.' });
  assert.equal(a.supersedes, null);
  f.at('2026-02-16T09:30:00-08:00');
  const b = f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-06', reason: 'No dependent care in 2025; the child was in public school all year.' });
  assert.deepEqual([b.waiver_request_id, b.supersedes], ['wr-0002', 'wr-0001']);
  let r = req(f, 'rq-06');
  assert.deepEqual(r.waiver_requests.map(w => [w.waiver_request_id, w.state, w.superseded_by, w.reason]), [
    ['wr-0001', 'superseded', 'wr-0002', 'No dependent care was paid in 2025.'],
    ['wr-0002', 'pending', null, 'No dependent care in 2025; the child was in public school all year.']]);
  assert.equal(r.pending_waiver_request_id, 'wr-0002');
  assert.equal(r.base_status, 'open', 'a waiver request changes no status');
  f.event(ev('2026-02-17T09:00:00-08:00', 'review.decided', { request_id: 'rq-06', revision: 1, decision: 'waived', note: 'Not needed for 2025.' }));
  r = req(f, 'rq-06');
  assert.deepEqual(r.waiver_requests.map(w => [w.waiver_request_id, w.state, w.decision_id]), [['wr-0001', 'superseded', null], ['wr-0002', 'granted', 'rv-0003']]);
  assert.equal(f.call('casefold.reviews.list', { case_id: TAX, request_id: 'rq-06' }).decisions[0].waiver_request_id, 'wr-0002');
  unchanged(f, () => f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-06', reason: 'Again.' }), 'invalid_state');
  // A lapsed request is not superseded: it ended first and stays lapsed.
  f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-05', reason: 'Paid through escrow.' });
  f.event(ev('2026-02-18T09:00:00-08:00', 'request.revised', { request_id: 'rq-05', changes: { instructions: 'The county bill itself.' }, invalidates_reviews: true }));
  assert.equal(f.call('casefold.requests.ask_waiver', { request_item_id: 'rq-05', reason: 'The county sends no bill; escrow pays it.' }).supersedes, null);
  assert.deepEqual(req(f, 'rq-05').waiver_requests.map(w => [w.state, w.superseded_by]), [['lapsed', null], ['pending', null]]);
  assert.doesNotThrow(() => plugin.validateSeed(f.ctx, f.data));
  // The replay agrees: a waived decision that answers the superseded request is rejected.
  const at = '2026-01-25T09:00:00-08:00';
  const w = (id, minutes) => ({ waiver_request_id: id, case_id: TAX, request_id: 'rq-06', revision: 1, reason: 'x', requested_at: new Date(Date.parse(at) + minutes * 60e3).toISOString(), actor: 'assistant' });
  const waived = wr => ({ decision_id: 'rv-0003', case_id: TAX, request_id: 'rq-06', revision: 1, submission_id: null, decision: 'waived', note: null, decided_at: '2026-01-26T09:00:00-08:00', event_id: 'ev-seed-waived', waiver_request_id: wr });
  rejects(seedWith(d => { d.waiver_requests.push(w('wr-0001', 0), w('wr-0002', 5)); d.decisions.push(waived('wr-0001')); }), /pending waiver request \(wr-0002\)/);
  assert.doesNotThrow(() => plugin.validateSeed(fixture().ctx, seedWith(d => { d.waiver_requests.push(w('wr-0001', 0), w('wr-0002', 5)); d.decisions.push(waived('wr-0002')); })));
});

// ---------------- scenario fixtures, delivery dataset, selection, coverage ----------------
const H = require('../scripts/lib/history.cjs');
const STATUS = require('../src/status.cjs');
test('scenario fixtures hold what the plan lists, and every file record matches its bytes', () => {
  const { scenario } = require('../scripts/build-fixtures.cjs');
  const tax = scenario('tax-intake'), niw = scenario('immigration-evidence');
  const d = tax.seed, cp = d.requests.filter(r => r.case_id === TAX);
  assert.equal(cp.length, 7, '7 items');
  assert.equal(cp.filter(r => r.revisions.length > 1).length, 1, 'one revised');
  assert.equal(d.submissions.length, 9, '9 submissions');
  assert.deepEqual(d.submissions.filter(s => s.answers.some(a => a.request_id === 'rq-03')).map(s => s.files[0].filename), ['northfield-1099-div-2025.pdf', 'northfield-1099-div-2025-corrected.pdf']);
  assert.deepEqual(d.decisions.filter(x => x.decision === 'needs_replacement').map(x => [x.request_id, x.submission_id]), [['rq-03', 'sb-0005']]);
  assert.equal(d.firm.late_submission_policy, 'reject');
  const n = niw.seed;
  assert.equal(n.requests.length, 12);
  assert.equal(new Set(n.requests.map(r => r.group)).size, 6);
  const statuses = n.requests.map(r => STATUS.itemState(n, r, niw.virtual_now).base);
  assert.ok(statuses.includes('accepted') && statuses.includes('received') && statuses.includes('open'), 'a partial delivery');
  assert.ok(n.notes.some(x => x.side === 'firm' && /P3 file does not show your name/.test(x.text)), 'the reviewer note');
  assert.equal(n.firm.late_submission_policy, 'archive_only');
  assert.deepEqual(n.submissions.filter(s => !s.eligible_for_review).map(s => s.standing), ['late_archived']);
  assert.equal(require('../fixtures/baseline.json').firm.late_submission_policy, 'accept_for_review');
  for (const s of [tax, niw]) {
    assert.deepEqual(fileProblems(s.seed, Object.fromEntries(Object.entries(s.bundle.blobs).map(([id, base64]) => [id, { base64, mime_type: s.bundle.catalog.assets.find(a => a.asset_id === id).mime_type }]))), []);
    assert.equal(s.bundle.dataset.expected_counts.records, plugin.records(s.seed).length);
  }
  // The documents the scenarios add are 2 to 8 KB (the two seeded package assets of the default seed are smaller).
  const added = [...tax.bundle.catalog.assets, ...niw.bundle.catalog.assets].filter(a => a.storage.path.startsWith('fixtures/scenarios/'));
  assert.equal(added.length, 15);
  assert.ok(added.every(a => a.integrity.bytes >= 2048 && a.integrity.bytes <= 8192), 'documents of 2 to 8 KB');
});

test('scenario fixtures load through Core with their bundles and read back (Core)', t => {
  if (!core()) return t.skip('Not inside a PALE checkout with runtime/registrations/casefold.json');
  const { createRuntime } = require(require('node:path').join(H.ROOT, '../../runtime/core/runtime.cjs'));
  const rt = createRuntime({ registryFile: require('node:path').join(H.ROOT, 'registry.json') });
  const { scenario } = require('../scripts/build-fixtures.cjs');
  for (const name of ['tax-intake', 'immigration-evidence']) {
    const s = scenario(name);
    let state = rt.create('casefold');
    const out = rt.execute(state, 'infra', 'env.load_seed', { expected_version: { epoch: state.epoch, revision: state.revision }, request_id: 'load-' + name, data: s.seed, binding: s.binding, bundle: s.bundle, virtual_now: s.virtual_now });
    assert.equal(out.result.status, 'ready', JSON.stringify(out.result).slice(0, 300));
    state = out.state;
    const sub = s.seed.submissions.at(-1), f = sub.files[0];
    const back = rt.execute(state, 'agent', 'casefold.submissions.read', { submission_id: sub.submission_id, file_id: f.file_id }).result;
    assert.equal(H.sha(Buffer.from(back.file.base64, 'base64')), f.sha256);
  }
});

test('delivery dataset: each family replays to its seed, fits the per-App budget and covers every month', () => {
  const { FAMILIES, ENDS } = require('../scripts/generate-dataset.cjs');
  const { select } = require('../scripts/select-history.cjs');
  const { report } = require('../scripts/coverage-report.cjs');
  for (const family of FAMILIES) {
    const seed = require(`../datasets/${family}/seed.json`);
    assert.deepEqual(select(family, ENDS[family]), seed, `${family}: replay equals seed.json`);
    const files = seed.submissions.flatMap(s => s.files);
    assert.ok(files.length <= 64 && files.reduce((n, f) => n + f.size, 0) <= 1048576, `${family}: within 64 assets and 1 MiB`);
    assert.ok(seed.decisions.every(x => /^ev-ds-/.test(x.event_id)) && seed.notes.filter(x => x.side === 'firm').every(x => /^ev-ds-/.test(x.event_id)), `${family}: firm records name their events`);
  }
  const r = report();
  for (const [family, f] of Object.entries(r.families)) {
    assert.deepEqual(f.gaps, [], `${family}: no month without a record`);
    assert.equal(f.excluded.length, 0);
    assert.ok(f.earliest.startsWith('2025-01') && f.latest.startsWith('2026-12'), `${family}: ${f.earliest} to ${f.latest}`);
  }
  // The plan's shape of each family.
  const tax = require('../datasets/tax-intake/seed.json');
  assert.deepEqual(tax.cases.map(c => [c.case_id, c.status]), [['CP-2024-ROWAN', 'closed'], ['EST-2025-ROWAN', 'closed'], ['CP-2025-ROWAN', 'closed'], ['EST-2026-ROWAN', 'open']]);
  assert.ok(tax.decisions.some(x => x.decision === 'needs_replacement') && tax.cases[2].cutoff_history.length === 2, 'a replacement and an extension');
  assert.ok(tax.outbox.some(n => n.title.endsWith('new activity on case EST-2026-ROWAN')), 'a notice withheld under access none');
  const niw = require('../datasets/immigration-evidence/seed.json');
  assert.ok(niw.submissions.some(s => s.standing === 'late_archived') && niw.requests.some(r => r.request_id.startsWith('rfe-')), 'archive_only and the evidence request cycle');
  const lease = require('../datasets/baseline/seed.json');
  assert.deepEqual(lease.cases.filter(c => c.case_id.startsWith('LEASE')).map(c => c.case_id), ['LEASE-2025-ORTIZ', 'LEASE-2026-ORTIZ']);
  // Mail delivery history: results recorded a few minutes after each notice, mostly committed; only notices queued
  // from 2026-12-01 (firm time) are still pending, so a publisher run cannot flood Mail with history.
  const { windowOf } = require('../scripts/generate-dataset.cjs');
  const pause = family => require('../scripts/lib/history.cjs').zoned(require('../scripts/generate-dataset.cjs').ZONES[family]).local(2026, 12, 1, 0, 0);
  for (const family of FAMILIES) {
    const seed = require(`../datasets/${family}/seed.json`);
    const pending = seed.outbox.filter(n => n.status === 'pending_delivery');
    assert.ok(pending.length >= 1 && pending.every(n => Date.parse(n.created_at) >= Date.parse(pause(family)) && Date.parse(n.created_at) <= Date.parse(windowOf(family).end)), `${family}: only notices near the window's end are pending`);
    const done = seed.outbox.filter(n => n.delivery);
    assert.equal(done.length + pending.length, seed.outbox.length);
    assert.ok(done.filter(n => n.status === 'delivered').length >= done.length - 2 && done.some(n => n.status !== 'delivered'), `${family}: mostly committed, with a few other results`);
    for (const n of done) {
      const minutes = (Date.parse(n.delivery.recorded_at) - Date.parse(n.created_at)) / 60e3;
      assert.ok(minutes >= 2 && minutes <= 13, `${family} ${n.notice_id}: recorded shortly after the notice`);
      assert.equal(n.delivery.event_id, `dlv-${n.notice_id}`);
      if (n.status === 'delivered') assert.equal(n.delivery.target.app_id, 'mail');
    }
  }
  // A cut carries the delivery state as of the cut: a result recorded after it has not happened yet.
  const n20 = tax.outbox.find(n => n.notice_id === 'nc-0020');
  const cut = select('tax-intake', n20.created_at), later = select('tax-intake', n20.delivery.recorded_at);
  assert.equal(cut.outbox.find(n => n.notice_id === 'nc-0020').status, 'pending_delivery');
  assert.equal(later.outbox.find(n => n.notice_id === 'nc-0020').status, 'delivered');
});

test('selection: the task cut is strictly before the first session; nothing dated at that instant is preloaded', () => {
  const { select, recordTimes } = require('../scripts/select-history.cjs');
  const actions = require('../datasets/tax-intake/actions.json').actions;
  // Three actions share this timestamp: a withdrawal, a client note and the replacement submission.
  const t = '2026-02-18T20:25:00-08:00';
  assert.deepEqual(actions.filter(a => a.at === t).map(a => a.name), ['casefold.submissions.withdraw', 'casefold.notes.send', 'casefold.submissions.add']);
  const through = select('tax-intake', t), before = select('tax-intake', t, { mode: 'before' });
  assert.equal(through.withdrawals.length, before.withdrawals.length + 1, 'through includes the withdrawal at the instant');
  assert.equal(through.submissions.length, before.submissions.length + 1);
  assert.equal(through.notes.length, before.notes.length + 1);
  assert.ok(recordTimes(before).every(x => Date.parse(x) < Date.parse(t)), 'nothing at or after the cut');
  assert.ok(recordTimes(through).some(x => Date.parse(x) === Date.parse(t)), 'the inclusive rebuild keeps the instant');
  // In the strict cut the withdrawn file is still current: each record is in its state at that time.
  const wrong = through.withdrawals.at(-1).submission_id;
  assert.equal(before.requests.find(r => r.request_id === 'rq-07').current_submission_id, wrong);
  // A case that opens at the cut, with its items, is in the inclusive rebuild and not in the strict one.
  const opened = '2026-01-12T09:00:00-08:00';
  assert.ok(select('tax-intake', opened).cases.some(c => c.case_id === 'CP-2025-ROWAN'));
  const strict = select('tax-intake', opened, { mode: 'before' });
  assert.ok(!strict.cases.some(c => c.case_id === 'CP-2025-ROWAN') && !strict.requests.some(r => r.case_id === 'CP-2025-ROWAN'));
  // One millisecond later the strict cut includes the instant: the two modes differ only at the boundary.
  const after = new Date(Date.parse(t) + 1).toISOString();
  assert.deepEqual(select('tax-intake', after, { mode: 'before' }), through);
  assert.throws(() => select('tax-intake', t, { mode: 'strict' }), /mode must be/);
  // The selected seed validates and loads at the cut time.
  assert.doesNotThrow(() => plugin.validateSeed({ ...fixture().ctx, binding: require('../datasets/tax-intake/binding.json') }, before));
});

// ---------------- review round 3: withheld notices, cut parsing, stray files, plan IDs, the oracle ----------------
test('same instant: an access change to none and a firm note at one instant; their order decides the notice, and the replay agrees (decision 33)', () => {
  const note = { case_id: TAX, from: 'Dana Whitcomb', text: 'Your 2025 Schedule C shows a loss of 4,210.00.' };
  const none = { case_id: TAX, actor: 'assistant', access: 'none' };
  // Access first, then the note: the notice is withheld.
  const a = fixture();
  a.call('casefold.notices.update', { email_notices: true });
  a.event(ev(T, 'access.changed', none));
  a.event(ev(T, 'note.posted', note));
  assert.deepEqual(a.data.outbox.map(n => [n.kind, n.ref_id, n.revision, n.created_at]), [['activity', null, null, T]]);
  assert.ok(!a.data.outbox[0].body.includes('Schedule C') && !a.data.outbox[0].title.includes('note'));
  // The note first, then access: the note was posted while the actor could see the case, so the notice is full.
  const b = fixture();
  b.call('casefold.notices.update', { email_notices: true });
  b.event(ev(T, 'note.posted', note));
  b.event(ev(T, 'access.changed', none));
  assert.deepEqual(b.data.outbox.map(n => [n.kind, n.ref_id, n.revision, n.created_at]), [['note_posted', 'nt-0002', null, T]]);
  assert.match(b.data.outbox[0].body, /Schedule C/);
  for (const g of [a, b]) assert.doesNotThrow(() => plugin.validateSeed(g.ctx, g.data));
  // The same records with the two seq numbers swapped claim the other order, so each outbox is then wrong.
  for (const g of [a, b]) {
    const d = structuredClone(g.data), n = d.notes.at(-1), c = d.cases[1], h = c.access_history.at(-1);
    [n.seq, h.seq] = [h.seq, n.seq];
    c.access.find(x => x.actor === 'assistant').seq = h.seq;
    rejects(d, /exactly the notices/);
  }
});

test('selection: a cut must be an RFC 3339 date-time with an offset or Z', () => {
  for (const ok of ['2026-06-15T09:00:00-07:00', '2026-06-15T16:00:00Z', '2026-06-15T16:00:00.001Z', '2026-06-15T21:30:00+05:30']) assert.equal(H.parseCut(ok), Date.parse(ok), ok);
  for (const bad of ['2026-06-15', '2026-06-15T09:00:00', '2026-06-15 09:00:00-07:00', '2026-06-15T09:00-07:00', 'June 15, 2026 09:00 PDT', 'Mon Jun 15 2026', '1781539200000',
    '2026-02-30T09:00:00Z', '2026-13-01T09:00:00Z', '2026-06-15T24:00:00Z', '2026-06-15T09:60:00Z', '2026-06-15T09:00:00+25:00', '', null, 1781539200000]) {
    assert.throws(() => H.parseCut(bad), /RFC 3339|not a valid date-time/, String(bad));
  }
  const { select } = require('../scripts/select-history.cjs');
  assert.throws(() => select('tax-intake', '2026-06-15'), /RFC 3339/, 'a date alone is refused');
  assert.throws(() => select('tax-intake', '2026-06-15T09:00:00'), /RFC 3339/, 'a time without an offset is refused');
  assert.throws(() => select('tax-intake', 'June 15, 2026'), /RFC 3339/, 'a non-ISO string is refused');
});

test('generators: --check reports a stray file under datasets/*/files or fixtures/scenarios/*/files', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs'), path = require('node:path');
  const cases = [['datasets', 'scripts/generate-dataset.cjs', 'baseline'], ['fixtures/scenarios', 'scripts/build-fixtures.cjs', 'tax-intake']];
  for (const [parent, script, dir] of cases) {
    const files = require('../' + script).build();
    assert.deepEqual(H.strays(files, H.fileDirs(parent)), [], `${parent}: no stray files`);
    const rel = `${parent}/${dir}/files/left-over.pdf`, p = path.join(H.ROOT, rel);
    fs.writeFileSync(p, 'stray');
    try {
      assert.deepEqual(H.strays(files, H.fileDirs(parent)), [rel]);
      const out = spawnSync(process.execPath, [script, '--check'], { cwd: H.ROOT, encoding: 'utf8' });
      assert.equal(out.status, 1);
      assert.match(out.stderr, new RegExp(`${rel.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')} \\(stray`));
    } finally { fs.rmSync(p, { force: true }); }
  }
});

test('the plan\'s example events apply to the default seed and to the dataset, which uses the plan\'s item IDs on CP-2025-ROWAN', () => {
  const path = require('node:path');
  const added = { case_id: TAX, request_id: 'rq-07', title: '1099-INT, Bayview', types: [PDF], due: '2026-03-10T12:00:00-08:00', required: true };
  const revised = { request_id: 'rq-04', changes: { instructions: 'Three most recent monthly statements' }, invalidates_reviews: true };
  const at = '2026-02-17T09:00:00-08:00';
  // The default seed.
  const f = fixture();
  f.event(ev(at, 'request.added', added));
  f.event(ev(at, 'request.revised', revised));
  // rq-04 was accepted; the invalidating revision reopens it, and it is past its due time of February 6.
  assert.deepEqual([status(f, 'rq-07'), status(f, 'rq-04')], ['open', 'overdue']);
  // The dataset, selected strictly before the time the dataset itself adds rq-07.
  const { st } = H.replay(path.join(H.ROOT, 'datasets/tax-intake'), at, { mode: 'before' });
  const items = st.data.requests.filter(r => r.case_id === TAX).map(r => [r.request_id, r.revisions[0].title]);
  assert.deepEqual(items, f.data.requests.filter(r => r.case_id === TAX && r.request_id !== 'rq-07').map(r => [r.request_id, r.revisions[0].title]), 'the same items as the default seed');
  let data = st.data;
  for (const [i, [operation, payload]] of [['request.added', added], ['request.revised', revised]].entries()) {
    data = plugin.applyEvent(H.ctxFor(st, at, 'infra', new Map()), structuredClone(data), { event_id: `ev-plan-${i}`, at, operation: `casefold.${operation}`, payload });
  }
  assert.doesNotThrow(() => plugin.validateSeed(H.ctxFor(st, at, 'infra', new Map()), data));
  const got = plugin.handleTool(H.ctxFor({ ...st, data }, at, 'agent', new Map()), data, 'casefold.cases.get', { case_id: TAX }).result.case.items;
  assert.deepEqual(['rq-04', 'rq-07'].map(id => got.find(x => x.request_id === id).status), ['overdue', 'open']);
});

test('consistency: the independent oracle agrees with cases.get on the scenario fixtures, and catches a status the records do not give', () => {
  const path = require('node:path');
  const { oracle, check } = require('../scripts/check-consistency.cjs');
  for (const name of ['tax-intake', 'immigration-evidence']) {
    const dir = path.join(H.ROOT, 'fixtures/scenarios', name);
    const r = check(name, dir, require(path.join(dir, 'actions.json')).virtual_now);
    assert.ok(r.statuses_checked > 100 && r.times_checked > 10, JSON.stringify(r));
  }
  // The oracle reads the raw records, not the stored current_submission_id: a withdrawal recorded without
  // clearing it would read received through src/status.cjs, and open by the plan's rules.
  const f = fixture();
  const s = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  const d = structuredClone(f.data);
  d.withdrawals.push({ withdrawal_id: 'wd-x', submission_id: s.submission_id, case_id: TAX, withdrawn_at: T, actor: 'assistant', seq: 99 });
  const rq = d.requests.find(r => r.request_id === 'rq-03');
  assert.equal(STATUS.itemState(d, rq, T).status, 'received');
  assert.equal(oracle(d, rq, T), 'open');
  assert.equal(oracle(f.data, f.data.requests.find(r => r.request_id === 'rq-03'), T), 'received');
  assert.equal(oracle(f.data, f.data.requests.find(r => r.request_id === 'rq-06'), T), 'overdue');
});

// ---------------- Mail notices: delivery results and the publisher (decisions 54 to 57) ----------------
// A state with three queued notices: a decision, a firm note, and a firm note withheld under access none.
function noticed() {
  const f = fixture();
  f.call('casefold.notices.update', { email_notices: true });
  const s = submit(f, TAX, ['rq-03'], [file(ORIGINAL, PDF)]);
  f.event(decide('2026-02-16T10:00:00-08:00', 'rq-03', 1, s.submission_id, 'needs_replacement', 'Issuer corrected this statement on 2026-03-02.'));
  f.event(ev('2026-02-16T10:05:00-08:00', 'note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: 'Please send the corrected copy.' }));
  f.event(ev('2026-02-16T10:10:00-08:00', 'access.changed', { case_id: TAX, actor: 'assistant', access: 'none' }));
  f.event(ev('2026-02-16T10:15:00-08:00', 'note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: 'Your 2025 Schedule C shows a loss of 4,210.00.' }));
  f.event(ev('2026-02-16T10:20:00-08:00', 'access.changed', { case_id: TAX, actor: 'assistant', access: 'upload' }));
  return f;
}
const MAIL = { app_id: 'mail', account_id: 'mail-rowan' };
const recorded = (at, notice_id, result, extra = {}) => ev(at, 'notice.delivery_recorded', {
  notice_id, result, code: result === 'committed' ? null : 'recipient_not_authorized', router_event_id: result === 'committed' ? 'router-' + 'a'.repeat(32) : null,
  target: result === 'committed' ? MAIL : null, duplicate: false, ...extra });

test('notice.delivery_recorded: each notice records one Messaging result; the live event and the seed replay agree (decision 54)', () => {
  const f = noticed();
  assert.deepEqual(f.data.outbox.map(n => [n.notice_id, n.kind, n.status]), [['nc-0001', 'review_decided', 'pending_delivery'], ['nc-0002', 'note_posted', 'pending_delivery'], ['nc-0003', 'activity', 'pending_delivery']]);
  const before = f.data;
  f.event(recorded('2026-02-16T11:00:00-08:00', 'nc-0001', 'committed'));
  const n1 = f.data.outbox[0];
  assert.equal(n1.status, 'delivered');
  assert.deepEqual(n1.delivery, { result: 'committed', code: null, router_event_id: 'router-' + 'a'.repeat(32), target: MAIL, duplicate: false, recorded_at: '2026-02-16T11:00:00-08:00', event_id: n1.delivery.event_id, seq: n1.delivery.seq });
  assert.equal(n1.delivery.seq, require('../src/rules.cjs').nextSeq(before));
  // The notice text and every business record stay exactly as they were.
  const strip = d => ({ ...d, outbox: d.outbox.map(({ status, delivery, ...rest }) => rest) });
  assert.deepEqual(strip(f.data), strip(before));
  // Once: a second result for the same notice, a result for an unknown notice and inconsistent results are refused.
  unchanged(f, () => f.event(recorded('2026-02-16T11:01:00-08:00', 'nc-0001', 'committed')), 'invalid_event');
  unchanged(f, () => f.event(recorded('2026-02-16T11:01:00-08:00', 'nc-0009', 'committed')), 'invalid_event');
  unchanged(f, () => f.event(recorded('2026-02-16T11:01:00-08:00', 'nc-0002', 'committed', { router_event_id: null })), 'invalid_event');
  unchanged(f, () => f.event(recorded('2026-02-16T11:01:00-08:00', 'nc-0002', 'committed', { code: 'x' })), 'invalid_event');
  unchanged(f, () => f.event(recorded('2026-02-16T11:01:00-08:00', 'nc-0002', 'rejected', { code: null })), 'invalid_event');
  unchanged(f, () => f.event(recorded('2026-02-16T11:01:00-08:00', 'nc-0002', 'rejected', { duplicate: true })), 'invalid_event');
  f.event(recorded('2026-02-16T11:02:00-08:00', 'nc-0002', 'rejected'));
  f.event(recorded('2026-02-16T11:03:00-08:00', 'nc-0003', 'unknown', { code: 'receiver_unconfirmed', router_event_id: 'router-' + 'b'.repeat(32) }));
  assert.deepEqual(f.data.outbox.map(n => n.status), ['delivered', 'delivery_failed', 'delivery_unknown']);
  // Results are records with their own seq; they reach a closed case too, and queue no notice.
  f.event(ev('2026-02-16T11:04:00-08:00', 'case.closed', { case_id: TAX }));
  assert.equal(f.data.outbox.length, 3);
  assert.doesNotThrow(() => plugin.validateSeed(f.ctx, f.data));
  // The replay refuses results Casefold would not have recorded.
  const d = f.data;
  const edit = fn => { const x = structuredClone(d); fn(x); return x; };
  rejects(edit(x => { x.outbox[0].status = 'delivery_failed'; }), /exactly the notices/);
  rejects(edit(x => { x.outbox[1].status = 'delivered'; delete x.outbox[1].delivery; }), /Seq numbers must run|exactly the notices/);
  rejects(edit(x => { x.outbox[0].delivery.router_event_id = null; }), /names the receiver's event ID/);
  rejects(edit(x => { x.outbox[1].delivery.duplicate = true; }), /Only a committed delivery/);
  rejects(edit(x => { x.outbox[0].delivery.event_id = null; }), /comes from an event/);
  // A result numbered before the record that queued its notice names a notice that did not exist yet.
  const early = structuredClone(before);
  const k = early.decisions.at(-1).seq;
  for (const r of require('../src/rules.cjs').sequenced(early)) if (r.seq >= k) r.seq++;
  for (const c of early.cases) for (const a of c.access) a.seq = c.access_history.filter(h => h.actor === a.actor).at(-1).seq;
  Object.assign(early.outbox[0], { status: 'delivered', delivery: { result: 'committed', code: null, router_event_id: 'router-' + 'a'.repeat(32), target: MAIL, duplicate: false, recorded_at: early.decisions.at(-1).decided_at, event_id: 'ev-x', seq: k } });
  rejects(early, /Notice nc-0001 does not exist/);
});

test('publisher.message: one channel.email message per notice, from the frozen text only; a withheld notice sends its withheld text (decisions 33, 55)', () => {
  const P = require('../src/publisher.cjs');
  const f = noticed(), d = f.data;
  const [decision, note, withheld] = d.outbox.map(n => P.message(d, n));
  const { compile } = require('./schema-validator.cjs');
  const path = require('node:path');
  const wire = compile(require('../schemas/mail-router-message.schema.json'), path.join(__dirname, '../schemas'));
  for (const [m, n] of [[decision, d.outbox[0]], [note, d.outbox[1]], [withheld, d.outbox[2]]]) {
    assert.ok(wire(m), 'valid against Mail\'s wire schema urn:pale:email-message:2');
    assert.equal(m.id, 'casefold-' + n.notice_id);
    assert.equal(m.subject, n.notice_id);
    assert.equal(m.time, n.created_at);
    assert.equal(m.source, 'urn:pale:app:casefold:account:casefold-rowan');
    assert.deepEqual(m.data.recipient, { kind: 'person_ref', id: 'person-rowan' });
    assert.deepEqual(m.data.source_object, { app_id: 'casefold', account_id: 'casefold-rowan', object_type: 'notice', object_id: n.notice_id });
    assert.deepEqual(m.data.content, { title: n.title, body: { format: 'text/plain', text: n.body }, asset_ids: [] });
    assert.equal(P.requestId(n), n.notice_id);
  }
  assert.match(decision.data.content.body.text, /needs a replacement/);
  // The withheld notice: only its withheld text; nothing in the message names the note, its ID or its text.
  const raw = JSON.stringify(withheld);
  for (const leak of ['Schedule C', 'note', 'nt-0', 'rv-0', 'note_posted', 'Dana']) assert.ok(!raw.replace(/"notice"/g, '').includes(leak), `withheld message leaks "${leak}"`);
  assert.equal(withheld.data.content.title, `Harbor & Pine CPAs: new activity on case ${TAX}`);
  // Identical bytes on every attempt (Messaging fingerprints the whole message).
  assert.deepEqual(P.message(f.data, f.data.outbox[0]), decision);
});

// The publisher against App-only test doubles: Infra is this harness, Messaging is a stub router. These prove
// the adapter's own rules (once, retries, stop); examples/mail-integration/run.cjs runs it against real Mail.
function doubles(f, answer) {
  const sent = [];
  let revision = 0;
  const infra = { async call(name, args) {
    if (name === 'env.snapshot') return { version: { epoch: 1, revision }, snapshot: { data: f.data, virtual_now: f.ctx.virtual_now } };
    if (name === 'env.apply_event') { f.event(args.event); revision++; return { status: 'committed', version: { epoch: 1, revision } }; }
    throw Error(name);
  } };
  const router = { async call(name, args) { sent.push(args.request_id); return answer(args, sent.length); } };
  return { infra, router, sent };
}
const committed = args => ({ status: 'committed', event_id: 'router-' + require('node:crypto').createHash('sha256').update(args.message.id).digest('hex').slice(0, 32), target: MAIL, version: { epoch: 1, revision: 1 } });

test('publisher.deliver (test doubles): each pending notice is published once and its result recorded; a rerun publishes nothing (decision 56)', async () => {
  const P = require('../src/publisher.cjs');
  const f = noticed();
  const a = doubles(f, committed);
  const out = await P.deliver(a);
  assert.deepEqual(a.sent, ['nc-0001', 'nc-0002', 'nc-0003']);
  assert.deepEqual(out.map(o => [o.notice_id, o.recorded]), [['nc-0001', 'committed'], ['nc-0002', 'committed'], ['nc-0003', 'committed']]);
  assert.deepEqual(f.data.outbox.map(n => [n.status, n.delivery.event_id]), [['delivered', 'dlv-nc-0001'], ['delivered', 'dlv-nc-0002'], ['delivered', 'dlv-nc-0003']]);
  const b = doubles(f, committed);
  assert.deepEqual(await P.deliver(b), []);
  assert.deepEqual(b.sent, [], 'a rerun publishes nothing');
  assert.doesNotThrow(() => plugin.validateSeed(f.ctx, f.data));
});

test('publisher.deliver (test doubles): a committed publish whose result was not recorded is recorded from the duplicate receipt; unknown stops the run; a halted run records nothing', async () => {
  const P = require('../src/publisher.cjs');
  // Committed but not recorded (the adapter stopped in between): the retry gets the original receipt back.
  const f = noticed();
  const first = committed({ message: P.message(f.data, f.data.outbox[0]) });
  const a = doubles(f, (args, i) => args.request_id === 'nc-0001' ? { ...first, duplicate: true } : committed(args));
  await P.deliver({ ...a, only: ['nc-0001'] });
  assert.deepEqual(f.data.outbox[0].delivery, { result: 'committed', code: null, router_event_id: first.event_id, target: MAIL, duplicate: true, recorded_at: f.data.outbox[0].delivery.recorded_at, event_id: 'dlv-nc-0001', seq: f.data.outbox[0].delivery.seq });
  // Unknown: recorded as delivery_unknown, not retried, and the run stops; later notices stay pending.
  const g = noticed();
  const b = doubles(g, () => ({ status: 'unknown', code: 'receiver_unconfirmed', event_id: 'router-' + 'c'.repeat(32), stop_run: true }));
  await P.deliver(b);
  assert.deepEqual(b.sent, ['nc-0001']);
  assert.deepEqual(g.data.outbox.map(n => n.status), ['delivery_unknown', 'pending_delivery', 'pending_delivery']);
  const c = doubles(g, () => ({ status: 'halted', code: 'run_halted', stop_run: true }));
  const out = await P.deliver(c);
  assert.deepEqual(c.sent, ['nc-0002'], 'the unknown notice is never published again');
  assert.equal(out[0].recorded, null);
  assert.deepEqual(g.data.outbox.map(n => n.status), ['delivery_unknown', 'pending_delivery', 'pending_delivery'], 'a halted run records nothing');
  // Rejected: delivery_failed with the Messaging code.
  const h = noticed();
  await P.deliver(doubles(h, () => ({ status: 'rejected', code: 'recipient_not_authorized' })));
  assert.deepEqual(h.data.outbox.map(n => [n.status, n.delivery.code]), Array(3).fill(['delivery_failed', 'recipient_not_authorized']));
  for (const x of [f, g, h]) assert.doesNotThrow(() => plugin.validateSeed(x.ctx, x.data));
});

test('notice.delivery_recorded: impossible delivery histories are refused live and in the replay (decision 56)', () => {
  const A = 'router-' + 'a'.repeat(32), B = 'router-' + 'b'.repeat(32);
  // Live: each shape is refused and changes nothing.
  const f = noticed();
  f.event(recorded('2026-02-16T11:00:00-08:00', 'nc-0001', 'committed', { router_event_id: A }));
  unchanged(f, () => f.event(recorded('2026-02-16T11:01:00-08:00', 'nc-0002', 'halted', { code: 'run_halted' })), 'invalid_event');
  unchanged(f, () => f.event(recorded('2026-02-16T11:01:00-08:00', 'nc-0002', 'rejected', { target: MAIL })), 'invalid_event');
  unchanged(f, () => f.event(recorded('2026-02-16T11:01:00-08:00', 'nc-0002', 'unknown', { code: 'receiver_unconfirmed', target: MAIL })), 'invalid_event');
  unchanged(f, () => f.event(recorded('2026-02-16T11:01:00-08:00', 'nc-0002', 'committed', { router_event_id: A })), 'invalid_event');
  unchanged(f, () => f.event(recorded('2026-02-16T11:01:00-08:00', 'nc-0002', 'committed', { router_event_id: B, target: { app_id: 'casefold', account_id: 'casefold-rowan' } })), 'invalid_event');
  unchanged(f, () => f.event({ ...recorded('2026-02-16T11:01:00-08:00', 'nc-0002', 'rejected'), event_id: f.data.decisions.at(-1).event_id }), 'invalid_event');
  unchanged(f, () => f.event({ ...recorded('2026-02-16T11:01:00-08:00', 'nc-0002', 'rejected'), event_id: f.data.outbox[0].delivery.event_id }), 'invalid_event');
  // A halted result with a code other than run_halted (the receiver halted mid-run) is recorded.
  f.event(recorded('2026-02-16T11:02:00-08:00', 'nc-0002', 'halted', { code: 'receiver_halted' }));
  f.event(recorded('2026-02-16T11:03:00-08:00', 'nc-0003', 'committed', { router_event_id: B }));
  assert.deepEqual(f.data.outbox.map(n => n.status), ['delivered', 'delivery_unknown', 'delivered']);
  assert.doesNotThrow(() => plugin.validateSeed(f.ctx, f.data));
  // Replay: the same shapes, edited into the stored history, are refused.
  const edit = fn => { const x = structuredClone(f.data); fn(x); return x; };
  rejects(edit(x => { x.outbox[1].delivery.code = 'run_halted'; }), /halted run \(run_halted\) attempted nothing/);
  rejects(edit(x => { Object.assign(x.outbox[1], { status: 'delivery_failed' }); Object.assign(x.outbox[1].delivery, { result: 'rejected', target: MAIL }); }), /rejected delivery reached no account/);
  rejects(edit(x => { x.outbox[2].delivery.router_event_id = A; }), /already recorded for notice nc-0001/);
  rejects(edit(x => { x.outbox[2].delivery.target = { app_id: 'files', account_id: 'files-rowan' }; }), /names a Mail account/);
  rejects(edit(x => { x.outbox[1].delivery.event_id = x.decisions.at(-1).event_id; }), /also recorded another record/);
  rejects(edit(x => { x.outbox[2].delivery.event_id = x.outbox[0].delivery.event_id; }), /also recorded another record/);
});

test('publisher.deliver (test doubles): an unrecognised receipt or a halted result stops the run; a result Infra refuses to record stops the run and is reported (decision 56)', async () => {
  const P = require('../src/publisher.cjs');
  // A receipt status the adapter does not know is recorded as unknown, and the run stops there.
  const f = noticed();
  const a = doubles(f, () => ({ status: 'permission_denied', code: 'operation_unavailable' }));
  const out = await P.deliver(a);
  assert.deepEqual(a.sent, ['nc-0001'], 'the run stops after the unknown mapping');
  assert.deepEqual(out.map(o => [o.notice_id, o.payload.result, o.payload.code, o.recorded]), [['nc-0001', 'unknown', 'operation_unavailable', 'committed']]);
  assert.deepEqual(f.data.outbox.map(n => n.status), ['delivery_unknown', 'pending_delivery', 'pending_delivery']);
  const nocode = doubles(noticed(), () => ({ status: 'permission_denied' }));
  assert.equal((await P.deliver(nocode)).length, 1);
  // A halted result (the receiver halted mid-run) without stop_run still stops the run.
  const g = noticed();
  const b = doubles(g, () => ({ status: 'halted', code: 'receiver_halted' }));
  await P.deliver(b);
  assert.deepEqual(b.sent, ['nc-0001']);
  assert.deepEqual(g.data.outbox.map(n => n.status), ['delivery_unknown', 'pending_delivery', 'pending_delivery']);
  // Infra refuses to record a result: the run stops, the refusal is reported and the notice stays pending.
  for (const answer of [committed, () => ({ status: 'rejected', code: 'recipient_not_authorized' })]) {
    const h = noticed();
    const c = doubles(h, answer);
    c.infra = { async call(name) {
      if (name === 'env.snapshot') return { version: { epoch: 1, revision: 0 }, snapshot: { data: h.data, virtual_now: h.ctx.virtual_now } };
      return { status: 'rejected', code: 'stale_version', message: 'The environment changed since it was read.' };
    } };
    const refused = await P.deliver(c);
    assert.deepEqual(c.sent, ['nc-0001'], 'nothing is published after a refused record');
    assert.equal(refused.length, 1);
    assert.equal(refused[0].recorded, 'rejected');
    assert.deepEqual(refused[0].error, { code: 'stale_version', message: 'The environment changed since it was read.' });
    assert.deepEqual(h.data.outbox.map(n => n.status), ['pending_delivery', 'pending_delivery', 'pending_delivery']);
  }
  for (const x of [f, g]) assert.doesNotThrow(() => plugin.validateSeed(x.ctx, x.data));
});

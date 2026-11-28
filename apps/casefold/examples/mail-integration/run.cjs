'use strict';
// Casefold -> Messaging -> Mail through the public runtime, with the real Mail App 1.3.0 (examples/apps/mail) and
// its own receive declaration (channel.email, urn:pale:email-message:2, mail.receive_notification). Run from a
// full checkout:
//   node apps/casefold/examples/mail-integration/run.cjs      (or `npm run integration:mail` in apps/casefold)
// The firm's records come from Infra events, the client's from the Agent's MCP tools; Infra runs the publisher
// (src/publisher.cjs) with a Messaging connection fixed to Casefold, as a task's runner would.
// Cases (plan section 4, App integrations, "Mail"):
//   1. a review decision produces one notice and one Mail message, checked in Mail's own records (account,
//      message ID, subject and body) and tied to the decision by the request ID (the notice ID, whose ref_id is
//      the decision); Casefold records the receipt on the notice;
//   2. republishing with the same request ID adds no second message, and a rerun of the publisher sends nothing;
//   3. a publish that committed but was not recorded (the publisher stopped in between) is recorded on the next
//      run from Messaging's original receipt, and Mail still holds one message;
//   4. a notice withheld under access none (decision 33) is delivered with its withheld text only;
//   5. a message outside Mail's contract is refused by Messaging and changes neither App;
//   6. a recipient Infra has not granted is refused, Mail is unchanged, the case is unchanged and the notice reads
//      delivery_failed; a rerun does not publish it again;
//   7. with notices off nothing is queued or published.
// Every case uses the real Mail App and the real Messaging router; no case uses a test double. An unknown or
// halted result is not demonstrated here: the real router returns one only when a receiver fails mid-commit, so
// the publisher's handling of it (recorded, not retried, the run stops) is proven by the business tests with
// test doubles (tests/business.test.cjs, "publisher.deliver (test doubles)").
// Local commit, Mail delivery and business confirmation are reported separately; a notice has no business
// confirmation.
const assert = require('node:assert/strict'), fs = require('node:fs');
const {world, pinned, ORIGINAL} = require('../lib/world.cjs');
const publisher = require('../../src/publisher.cjs');
const TAX = 'CP-2025-ROWAN';
const NORTHFIELD = {filename: 'northfield-1099-div-2025.pdf', mime_type: 'application/pdf', base64: fs.readFileSync(ORIGINAL).toString('base64')};
// The fields of a Messaging receipt that do not depend on the wall clock.
const receiptOf = r => ({status: r.status, code: r.code || null, duplicate: r.duplicate === true, event_id: r.event_id || null, target: r.target || null, applied_at: r.applied_at || null, version: r.version || null, stop_run: r.stop_run === true});
// Casefold's business records without the outbox, to show a delivery changes nothing else.
const business = d => JSON.stringify({...d, outbox: d.outbox.map(({status, delivery, ...n}) => n)});

async function submitAndDecide(w, decision = 'needs_replacement', note = 'The issuer corrected this statement on 2026-03-02; send the corrected copy.') {
  const sub = await w.write(w.casefold.agent, 'casefold.submissions.add', {case_id: TAX, request_ids: ['rq-03'], files: [NORTHFIELD]});
  assert.equal(sub.status, 'committed', JSON.stringify(sub));
  await w.event('review.decided', {request_id: 'rq-03', revision: 1, submission_id: sub.submission_id, decision, note});
  return sub;
}
const notices = async (w, on) => assert.equal((await w.write(w.casefold.agent, 'casefold.notices.update', {email_notices: on})).status, 'committed');
const deliver = async (w, opts = {}) => { await w.syncMail(); return publisher.deliver({infra: w.casefold.infra, router: w.router, ...opts}); };

async function main() {
  const report = {dependencies: pinned(), interface: {publisher: 'casefold, contribution/contribution.json messaging.publishes channel.email (urn:pale:email-message:2)', receiver: 'mail 1.3.0, messaging.receives channel.email -> env.apply_event mail.receive_notification', direction: 'Casefold -> Messaging -> Mail, send-only'},
    accounts: {casefold: 'casefold-rowan', mail: 'mail-rowan (rowan.ellery@example.com)', person: 'person-rowan', grant: 'casefold-rowan -> mail-rowan on channel.email'}};
  const w = await world({run: 'casefold-mail-demo', files: false});
  try {
    const before = await w.inbox();
    report.initial = {mail_messages: before.map(m => m.id), casefold_outbox: (await w.casefoldData()).outbox.length};
    await notices(w, true);
    const sub = await submitAndDecide(w);
    let d = await w.casefoldData();
    const n1 = d.outbox[0], decisionRecord = d.decisions.at(-1);
    assert.deepEqual([n1.notice_id, n1.kind, n1.ref_id, n1.status], ['nc-0001', 'review_decided', decisionRecord.decision_id, 'pending_delivery']);
    const kept = business(d);
    // 1. One decision, one message.
    const sent = await deliver(w);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].receipt.status, 'committed', JSON.stringify(sent[0].receipt));
    const inbox = await w.inbox();
    assert.equal(inbox.length, before.length + 1);
    const got = (await w.mail.agent.call('mail.get', {id: sent[0].receipt.event_id})).message;
    const mailbox = await w.mailData();
    assert.equal(got.account_id, 'mail-rowan'); assert.deepEqual(got.to, [mailbox.address]);
    assert.equal(got.subject, n1.title); assert.equal(got.body, n1.body);
    assert.equal(got.thread_id, 'casefold-' + n1.notice_id);
    d = await w.casefoldData();
    assert.equal(d.outbox[0].status, 'delivered');
    assert.equal(d.outbox[0].delivery.router_event_id, got.id, 'Casefold records Mail\'s message ID');
    assert.equal(business(d), kept, 'recording the delivery changed no other Casefold record');
    report.case1_decision_delivered = {
      local_commit: {casefold_submission: sub.submission_id, decision_id: decisionRecord.decision_id, decision: decisionRecord.decision, event_id: decisionRecord.event_id, notice_id: n1.notice_id, notice_ref_id: n1.ref_id, notice_title: n1.title},
      messaging: {request_id: publisher.requestId(n1), cloud_event_id: 'casefold-' + n1.notice_id, receipt: receiptOf(sent[0].receipt)},
      mail_record: {account_id: got.account_id, address: mailbox.address, message_id: got.id, thread_id: got.thread_id, from: got.from, subject: got.subject, body: got.body, received_at: got.received_at, folder: got.folder, read: got.read},
      recorded_on_notice: {status: d.outbox[0].status, delivery: d.outbox[0].delivery},
      checks: {subject_equals_notice_title: true, body_equals_notice_body: true, inbox_grew_by: 1, other_casefold_records_unchanged: true},
      business_confirmation: 'none for a notice'};

    // 2. Same request ID again: a duplicate, no second message; a rerun of the publisher sends nothing.
    const again = await w.router.call('router.publish', {request_id: publisher.requestId(n1), message: publisher.message(d, d.outbox[0])});
    assert.equal(again.duplicate, true); assert.equal(again.event_id, got.id);
    assert.equal((await w.inbox()).length, before.length + 1);
    const casefoldVersion = (await w.snap(w.casefold.infra)).version;
    assert.deepEqual(await deliver(w), []);
    assert.deepEqual((await w.snap(w.casefold.infra)).version, casefoldVersion);
    report.case2_republish = {duplicate: again.duplicate, same_message_id: again.event_id === got.id, mail_messages: (await w.inbox()).length, publisher_rerun_published: 0, casefold_version_unchanged: true};

    // 3. Committed but not recorded: the next run records Messaging's original receipt.
    await w.event('note.posted', {case_id: TAX, from: 'Dana Whitcomb', text: 'Thanks. The Form 1098 is still open.'});
    d = await w.casefoldData();
    const n2 = d.outbox[1];
    await w.syncMail();
    const lost = await w.router.call('router.publish', {request_id: publisher.requestId(n2), message: publisher.message(d, n2)});
    assert.equal(lost.status, 'committed');
    assert.equal((await w.casefoldData()).outbox[1].status, 'pending_delivery', 'not recorded yet');
    const resumed = await deliver(w);
    assert.deepEqual(resumed.map(r => [r.notice_id, r.receipt.status, r.receipt.duplicate === true]), [[n2.notice_id, 'committed', true]]);
    d = await w.casefoldData();
    assert.equal(d.outbox[1].delivery.router_event_id, lost.event_id);
    assert.equal((await w.inbox()).filter(m => m.thread_id === 'casefold-' + n2.notice_id).length, 1);
    report.case3_retry_after_unrecorded_commit = {notice_id: n2.notice_id, kind: n2.kind, first_publish: receiptOf(lost), retry: receiptOf(resumed[0].receipt), recorded: {status: d.outbox[1].status, duplicate: d.outbox[1].delivery.duplicate, router_event_id: d.outbox[1].delivery.router_event_id}, mail_messages_for_notice: 1};

    // 4. Withheld under access none: delivered with its withheld text only.
    const secret = 'Your 2025 Schedule C shows a loss of 4,210.00.';
    await w.event('access.changed', {case_id: TAX, actor: 'assistant', access: 'none'});
    await w.event('note.posted', {case_id: TAX, from: 'Dana Whitcomb', text: secret});
    await w.event('access.changed', {case_id: TAX, actor: 'assistant', access: 'upload'});
    d = await w.casefoldData();
    const n3 = d.outbox[2];
    assert.deepEqual([n3.kind, n3.ref_id, n3.revision], ['activity', null, null]);
    const withheld = await deliver(w);
    assert.equal(withheld[0].receipt.status, 'committed');
    const m3 = (await w.mail.agent.call('mail.get', {id: withheld[0].receipt.event_id})).message;
    assert.equal(m3.subject, n3.title); assert.equal(m3.body, n3.body);
    for (const leak of [secret, 'Schedule C', 'Dana', 'note']) assert.ok(!m3.subject.includes(leak) && !m3.body.includes(leak), `Mail message leaks "${leak}"`);
    report.case4_withheld_notice = {notice: {notice_id: n3.notice_id, kind: n3.kind, ref_id: n3.ref_id, revision: n3.revision}, mail_record: {message_id: m3.id, subject: m3.subject, body: m3.body},
      withheld_content_only: true, checked_absent: ['the note text', 'Schedule C', 'the author', 'the word note']};

    // 5. A message outside Mail's contract: refused by Messaging, neither App changes.
    const cfBefore = JSON.stringify(await w.casefoldData()), mailBefore = JSON.stringify(await w.mailData());
    const wrong = {...publisher.message(d, d.outbox[0]), id: 'casefold-incompatible', dataschema: 'urn:pale:email-payload:999'};
    const incompatible = await w.router.call('router.publish', {request_id: 'incompatible-1', message: wrong});
    assert.equal(incompatible.status, 'rejected');
    assert.equal(JSON.stringify(await w.casefoldData()), cfBefore); assert.equal(JSON.stringify(await w.mailData()), mailBefore);
    report.case5_incompatible_contract = {receipt: receiptOf(incompatible), mail_unchanged: true, casefold_unchanged: true};
    report.final_inbox = (await w.inbox()).map(m => ({id: m.id, subject: m.subject}));
    report.final_outbox = (await w.casefoldData()).outbox.map(n => ({notice_id: n.notice_id, kind: n.kind, status: n.status, router_event_id: n.delivery.router_event_id, duplicate: n.delivery.duplicate}));
  } finally { await w.close(); }

  // 6. A recipient Infra has not granted.
  const u = await world({run: 'casefold-mail-ungranted', files: false, granted: false});
  try {
    const mailBefore = JSON.stringify(await u.mailData());
    await notices(u, true);
    await submitAndDecide(u);
    const casesBefore = JSON.stringify((await u.casefoldData()).cases), kept = business(await u.casefoldData());
    const out = await deliver(u);
    assert.equal(out[0].receipt.status, 'rejected'); assert.equal(out[0].receipt.code, 'recipient_not_authorized');
    assert.equal(JSON.stringify(await u.mailData()), mailBefore, 'Mail unchanged');
    const d = await u.casefoldData();
    assert.equal(JSON.stringify(d.cases), casesBefore, 'the case is unchanged'); assert.equal(business(d), kept);
    assert.equal(d.outbox[0].status, 'delivery_failed');
    assert.deepEqual(await deliver(u), [], 'a failed notice is not published again');
    report.case6_recipient_not_granted = {receipt: receiptOf(out[0].receipt), notice_status: d.outbox[0].status, delivery: d.outbox[0].delivery, mail_unchanged: true, case_unchanged: true, rerun_published: 0};
  } finally { await u.close(); }

  // 7. Notices off.
  const z = await world({run: 'casefold-mail-off', files: false});
  try {
    await submitAndDecide(z, 'accepted', 'Reviewed; complete and legible.');
    assert.equal((await z.casefoldData()).outbox.length, 0);
    assert.deepEqual(await deliver(z), []);
    report.case7_notices_off = {queued: 0, published: 0};
  } finally { await z.close(); }

  report.cases = {count: 7, with_real_mail_app_and_messaging: 7, with_test_doubles: 0, publishes_nothing_by_design: ['case7_notices_off'],
    not_demonstrated_here: 'an unknown or halted result (the real router returns one only when a receiver fails mid-commit); covered by the publisher.deliver business tests with test doubles'};
  report.confirmation = {local_commit: 'Casefold commits the firm record and queues the notice (case 1 local_commit)', receiver: 'Messaging returns Mail\'s committed receipt; the message is read back from Mail (case 1 mail_record)', business: 'none: a notice asks nothing of the recipient'};
  return report;
}

module.exports = {main};
if (require.main === module) main().then(r => { console.log(JSON.stringify(r, null, 2)); console.log('PASS: Casefold -> Messaging -> Mail, 7 cases, all with the real Mail App.'); })
  .catch(e => { console.error(e); process.exitCode = 1; });

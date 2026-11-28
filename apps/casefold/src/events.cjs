'use strict';
// Firm-side changes arrive only as Infra events. Each handler validates before it changes anything and
// throws invalid_event otherwise; Core then keeps the previous state. Handlers observe the event's time.
// Case state changes (status, cutoff, access) go through src/rules.cjs, which the seed replay also uses.
// Every record a handler appends gets the next seq (R.nextSeq, decision 32).
// While email_notices is on, a new or revised request, a decision and a firm note queue a notice; Infra records
// each notice's Mail delivery result with casefold.notice.delivery_recorded.
const { fail, copy, nextId } = require('./util.cjs');
const S = require('./status.cjs');
const R = require('./rules.cjs');
const N = require('./notices.cjs');
const { log } = require('./diagnostics.cjs');
const APP = 'casefold';
const bad = message => fail('invalid_event', message);

function find(list, key, value, what) {
  const item = list.find(x => x[key] === value);
  if (!item) bad(`${what} ${value} does not exist.`);
  return item;
}
function openCase(data, caseId) {
  const c = find(data.cases, 'case_id', caseId, 'Case');
  if (c.status !== 'open') bad(`Case ${caseId} is ${c.status}; the firm cannot change it until it is reopened.`);
  return c;
}
function checkTypes(data, types) {
  const off = types.filter(t => !data.firm.accepted_types.includes(t));
  if (off.length) bad(`The firm does not accept ${off.join(', ')}.`);
}

function requestAdded(ctx, data, e) {
  const p = e.payload;
  openCase(data, p.case_id);
  if (data.requests.some(r => r.request_id === p.request_id)) bad(`Request item ${p.request_id} already exists.`);
  checkTypes(data, p.types);
  data.requests.push({
    request_id: p.request_id, case_id: p.case_id, group: p.group ?? null, current_submission_id: null,
    revisions: [{ revision: 1, created_at: e.at, title: p.title, instructions: p.instructions ?? null, types: copy(p.types), due: p.due, required: p.required, invalidates_reviews: false, event_id: e.event_id, seq: R.nextSeq(data) }]
  });
  const req = data.requests.at(-1);
  N.queue(data, 'request_added', { req, rev: req.revisions[0] }, e.at);
  log(ctx, 'casefold.request.added', { request_id: p.request_id, event_id: e.event_id });
}

function requestRevised(ctx, data, e) {
  const p = e.payload;
  const req = find(data.requests, 'request_id', p.request_id, 'Request item');
  openCase(data, req.case_id);
  const prev = S.currentRevision(req);
  const fields = Object.keys(p.changes);
  if (!fields.length) bad('A revision must change at least one field.');
  const next = { ...copy(prev), ...copy(p.changes), revision: prev.revision + 1, created_at: e.at, invalidates_reviews: p.invalidates_reviews, event_id: e.event_id, seq: R.nextSeq(data) };
  if (!R.changesSomething(prev, next)) bad(`The revision of ${p.request_id} changes nothing.`);
  if (p.changes.types) checkTypes(data, p.changes.types);
  req.revisions.push(next);
  N.queue(data, 'request_revised', { req, rev: next }, e.at);
  log(ctx, 'casefold.request.revised', { request_id: p.request_id, revision: prev.revision + 1, fields, invalidates_reviews: p.invalidates_reviews, event_id: e.event_id });
}

// The checks of plan section 2, "What the firm's reviewer is", shared with the seed replay (src/rules.cjs).
function reviewDecided(ctx, data, e) {
  const p = e.payload;
  const req = find(data.requests, 'request_id', p.request_id, 'Request item');
  openCase(data, req.case_id);
  const d = {
    decision_id: nextId('rv', new Set(data.decisions.map(x => x.decision_id))), case_id: req.case_id, request_id: req.request_id,
    revision: p.revision, submission_id: p.submission_id ?? null, decision: p.decision, note: p.note ?? null, decided_at: e.at, event_id: e.event_id,
    waiver_request_id: null, seq: R.nextSeq(data)
  };
  if (p.decision === 'waived' && p.submission_id !== undefined) bad('A waived decision names no submission.');
  // A waived decision answers the item's pending waiver request, if there is one.
  if (p.decision === 'waived') d.waiver_request_id = S.pendingWaiver(data, req.request_id)?.waiver_request_id ?? null;
  R.checkDecision(data, d, bad);
  data.decisions.push(d);
  N.queue(data, 'review_decided', d, e.at);
  log(ctx, 'casefold.review.decided', { decision_id: d.decision_id, request_id: req.request_id, decision: p.decision, event_id: e.event_id });
}

function notePosted(ctx, data, e) {
  const p = e.payload;
  openCase(data, p.case_id);
  const n = { note_id: nextId('nt', new Set(data.notes.map(x => x.note_id))), case_id: p.case_id, side: 'firm', author: p.from, text: p.text, posted_at: e.at, event_id: e.event_id, seq: R.nextSeq(data) };
  R.checkFirmNote(data, n, bad);
  data.notes.push(n);
  N.queue(data, 'note_posted', n, e.at);
  log(ctx, 'casefold.note.posted', { note_id: n.note_id, event_id: e.event_id });
}
function cutoffSet(ctx, data, e) {
  const c = find(data.cases, 'case_id', e.payload.case_id, 'Case');
  R.setCutoff(c, e.payload.cutoff, e.at, R.nextSeq(data), bad);
  log(ctx, 'casefold.case.cutoff_set', { case_id: c.case_id, event_id: e.event_id });
}
// The client changes an actor's access; this applies to closed cases too, since it changes no firm record.
function accessChanged(ctx, data, e) {
  const c = find(data.cases, 'case_id', e.payload.case_id, 'Case');
  R.setAccess(c, e.payload.actor, e.payload.access, e.at, R.nextSeq(data), bad);
  log(ctx, 'casefold.access.changed', { case_id: c.case_id, actor: e.payload.actor, access: e.payload.access, event_id: e.event_id });
}
// The receiver result of publishing one notice (src/publisher.cjs), recorded by Infra once per notice. It changes
// no case record, so it also applies to a closed case or under access none; it queues no notice.
function deliveryRecorded(ctx, data, e) {
  const p = e.payload;
  const n = N.checkDelivery(data, p, bad, e.event_id);
  N.recordDelivery(n, p, e.at, e.event_id, R.nextSeq(data));
  log(ctx, 'casefold.notice.delivery_recorded', { notice_id: n.notice_id, result: p.result, event_id: e.event_id });
}
const statusChange = status => (ctx, data, e) => {
  const c = find(data.cases, 'case_id', e.payload.case_id, 'Case');
  R.setStatus(c, status, e.at, R.nextSeq(data), bad);
  log(ctx, `casefold.case.${status === 'closed' ? 'closed' : 'reopened'}`, { case_id: c.case_id, event_id: e.event_id });
};

const HANDLERS = {
  [`${APP}.note.posted`]: notePosted,
  [`${APP}.case.cutoff_set`]: cutoffSet,
  [`${APP}.access.changed`]: accessChanged,
  [`${APP}.case.closed`]: statusChange('closed'),
  [`${APP}.case.reopened`]: statusChange('open'),
  [`${APP}.request.added`]: requestAdded,
  [`${APP}.request.revised`]: requestRevised,
  [`${APP}.review.decided`]: reviewDecided,
  [`${APP}.notice.delivery_recorded`]: deliveryRecorded
};
function applyEvent(ctx, data, event) {
  const handler = HANDLERS[event.operation];
  if (!handler) bad(`Casefold does not accept ${event.operation}.`);
  handler(ctx, data, event);
  return data;
}
module.exports = { applyEvent, HANDLERS };

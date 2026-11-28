'use strict';
// Plain-text email notices (plan section 3, Mail 1.3.0, optional). While the client's email_notices is on, a new
// or revised request, a review decision and a firm note each queue one notice in the outbox with frozen text.
// src/publisher.cjs publishes pending notices to Mail through Messaging; Infra then records each receiver result
// with casefold.notice.delivery_recorded, once per notice (recordDelivery below, used by the live event and the
// seed replay alike). A notice is delivered exactly as frozen: a withheld notice carries only its withheld text.
// When the bound actor's access on the case is none at the time of the record, the notice is still queued but
// says only that the case has new activity (decision 33): kind `activity`, no ref_id and no revision, so it does
// not reveal whether a request, a decision or a note was made, which item it concerned or its revision number.
// The text is frozen when queued, so a later access change never rewrites it.
const { nextId } = require('./util.cjs');
const S = require('./status.cjs');
const { levelOf } = require('./access.cjs');

const caseIdOf = (kind, ref) => kind === 'request_added' || kind === 'request_revised' ? ref.req.case_id : ref.case_id;
function withheld(data, case_id) {
  const firm = data.firm.name, c = data.cases.find(x => x.case_id === case_id);
  return { kind: 'activity', case_id, ref_id: null, revision: null, title: `${firm}: new activity on case ${case_id}`, body: `${firm} has new activity on case ${case_id} (${c.title}).\n` };
}
function content(data, kind, ref) {
  const firm = data.firm.name;
  const c = data.cases.find(x => x.case_id === caseIdOf(kind, ref));
  if (levelOf(data, c) === 'none') return withheld(data, c.case_id);
  if (kind === 'note_posted') {
    return { kind, case_id: ref.case_id, ref_id: ref.note_id, revision: null, title: `${firm}: a note on case ${ref.case_id}`, body: `${ref.author} wrote on case ${ref.case_id}:\n\n${ref.text}\n` };
  }
  if (kind === 'review_decided') {
    const req = data.requests.find(r => r.request_id === ref.request_id);
    const title = req.revisions[ref.revision - 1].title;
    const word = { accepted: 'accepted', needs_replacement: 'needs a replacement', waived: 'was waived' }[ref.decision];
    const body = `Request item ${ref.request_id} (${title}) on case ${ref.case_id} ${word}.` + (ref.submission_id ? ` Submission: ${ref.submission_id}.` : '') + (ref.note ? `\n\nReviewer's note: ${ref.note}` : '') + '\n';
    return { kind, case_id: ref.case_id, ref_id: ref.decision_id, revision: ref.revision, title: `${firm}: ${title} ${word}`, body };
  }
  const { req, rev } = ref;
  const due = rev.due ? ` Due: ${rev.due}.` : '';
  const what = kind === 'request_added' ? 'requests' : `revised its request (revision ${rev.revision})`;
  const body = `${firm} ${what} on case ${req.case_id}: ${rev.title} (${req.request_id}).${due}` + (rev.instructions ? `\n\n${rev.instructions}` : '') + `\n\nAccepted types: ${rev.types.join(', ')}.\n`;
  return { kind, case_id: req.case_id, ref_id: req.request_id, revision: rev.revision, title: `${firm}: ${kind === 'request_added' ? 'new request' : 'revised request'}, ${rev.title}`, body };
}
// The notice a record queues. `at` is the business time of the record that caused it, exactly as stored.
const notice = (data, kind, ref, at, notice_id) =>
  ({ notice_id, ...content(data, kind, ref), created_at: at, recipient_person_id: data.owner_person_id, status: 'pending_delivery' });
// Queue a notice when notices are on.
function queue(data, kind, ref, at) {
  if (!data.preferences.email_notices) return null;
  const n = notice(data, kind, ref, at, nextId('nc', new Set(data.outbox.map(x => x.notice_id))));
  data.outbox.push(n);
  return n;
}
const revisionKind = rev => rev.revision === 1 ? 'request_added' : 'request_revised';

// ---------- delivery results (decisions 54 to 57) ----------
// The Messaging result a publish returned, as the notice status it leaves. A rejected publish changed nothing
// in Mail; an unknown or halted one may have, so it is never retried automatically.
const DELIVERY_STATUS = { committed: 'delivered', rejected: 'delivery_failed', unknown: 'delivery_unknown', halted: 'delivery_unknown' };
// Every event ID a stored record carries: request revisions, review decisions, firm notes and recorded deliveries.
const eventIds = data => [
  ...data.requests.flatMap(r => r.revisions.map(v => v.event_id)), ...data.decisions.map(d => d.event_id),
  ...data.notes.map(n => n.event_id), ...data.outbox.map(n => n.delivery && n.delivery.event_id)
].filter(id => id);
// Check one delivery result against the notice it names, as the outbox stands. `p` is the event payload
// (live) or the stored delivery (replay); `event_id` is the event that records it. Returns the notice.
function checkDelivery(data, p, bad, event_id) {
  const n = data.outbox.find(x => x.notice_id === p.notice_id);
  if (!n) bad(`Notice ${p.notice_id} does not exist.`);
  if (n.status !== 'pending_delivery') bad(`Notice ${n.notice_id} is already ${n.status}; each notice is published and recorded once.`);
  if (event_id && eventIds(data).includes(event_id)) bad(`Event ${event_id} already recorded another record; a delivery result is recorded by an event of its own.`);
  // A run Messaging had already halted attempted nothing, so the publisher records nothing for it (decision 56).
  if (p.result === 'halted' && p.code === 'run_halted') bad('A halted run (run_halted) attempted nothing; no delivery result is recorded for it.');
  if (p.result === 'committed') {
    if (!p.router_event_id || !p.target) bad('A committed delivery names the receiver\'s event ID and the target account.');
    if (p.code !== null) bad('A committed delivery has no error code.');
    if (p.target.app_id !== 'mail') bad('A committed delivery names a Mail account as its target; notices go only to Mail.');
  } else {
    if (!p.code) bad(`A ${p.result} delivery names the Messaging code.`);
    if (p.duplicate) bad('Only a committed delivery can be a duplicate of an earlier publish.');
    if (p.target) bad(`A ${p.result} delivery reached no account and names no target.`);
  }
  // Mail gives each message its own ID, so two notices never share a receiver event ID.
  if (p.router_event_id) {
    const other = data.outbox.find(x => x !== n && x.delivery && x.delivery.router_event_id === p.router_event_id);
    if (other) bad(`Receiver event ID ${p.router_event_id} is already recorded for notice ${other.notice_id}; each Mail message answers one notice.`);
  }
  return n;
}
function recordDelivery(n, p, at, event_id, seq) {
  n.status = DELIVERY_STATUS[p.result];
  n.delivery = { result: p.result, code: p.code, router_event_id: p.router_event_id, target: p.target ? { app_id: p.target.app_id, account_id: p.target.account_id } : null, duplicate: p.duplicate, recorded_at: at, event_id, seq };
  return n;
}
module.exports = { content, notice, queue, revisionKind, eventIds, checkDelivery, recordDelivery, DELIVERY_STATUS, S };

'use strict';
// Rules shared by the live event handlers (src/events.cjs, error invalid_event) and the seed replay
// (src/model.cjs, error invalid_seed), so a seed is accepted exactly when Casefold could have produced it.
// Each check takes `bad`, the function that throws the caller's error.
const { ms } = require('./util.cjs');
const S = require('./status.cjs');
const REVISED_FIELDS = ['title', 'instructions', 'types', 'due', 'required'];

// Every record Casefold appends carries `seq`, one more than the highest in the state (decision 32), so the
// order of records at the same instant is stored, not guessed. The current access records mirror the latest
// access_history entry per actor and are not counted separately. Notices carry no seq: each is queued by the
// record that caused it, so the outbox order follows from the seq order. A notice's delivery result is a record
// of its own and carries a seq.
function sequenced(data) {
  const out = [];
  for (const c of data.cases) out.push(...c.status_history, ...c.access_history, ...c.cutoff_history);
  out.push(...data.preferences.history);
  for (const r of data.requests) out.push(...r.revisions);
  out.push(...data.submissions, ...data.withdrawals, ...data.waiver_requests, ...data.notes, ...data.decisions);
  for (const n of data.outbox) if (n.delivery) out.push(n.delivery);
  return out;
}
const nextSeq = data => sequenced(data).reduce((m, r) => Math.max(m, r.seq), 0) + 1;
const blank = value => typeof value !== 'string' || !value.trim();

// Nothing reaches a closed case until it is reopened. Callers hold the case as it stood at that time
// (live data, or the replay's state).
function notClosed(c, at, bad) {
  if (c.status !== 'open') bad(`Case ${c.case_id} is ${c.status || 'not open yet'} at ${at}; nothing reaches it until it is reopened.`);
}

// ---------- case state changes, applied by the live events and by the seed replay alike ----------
// Each appends to the case's history and sets the current value.
function setStatus(c, status, at, seq, bad) {
  if (status === 'open' && c.status === 'open') bad(`Case ${c.case_id} is already open.`);
  if (status === 'closed' && c.status !== 'open') bad(`Case ${c.case_id} is not open, so it cannot be closed.`);
  if (status === 'open' && c.status === null && ms(at) !== ms(c.opened_at)) bad(`Case ${c.case_id} must first open at opened_at.`);
  c.status = status;
  c.closed_at = status === 'closed' ? at : null;
  c.status_history.push({ status, at, seq });
}
// "Sets or extends the review cutoff. Never earlier than the current virtual time."
function setCutoff(c, cutoff, at, seq, bad) {
  notClosed(c, at, bad);
  if (ms(cutoff) < ms(at)) bad(`A cutoff is never set earlier than the current time (${at}).`);
  if (c.cutoff !== null && ms(c.cutoff) === ms(cutoff)) bad(`Case ${c.case_id} already has the cutoff ${cutoff}.`);
  c.cutoff = cutoff;
  c.cutoff_history.push({ cutoff, set_at: at, seq });
}
function setAccess(c, actor, level, at, seq, bad) {
  const rec = c.access.find(a => a.actor === actor);
  if (rec && rec.level === level) bad(`${actor} already has ${level} access on case ${c.case_id}.`);
  const entry = { actor, level, changed_at: at, seq };
  if (rec) Object.assign(rec, entry); else c.access.push(entry);
  c.access_history.push({ ...entry });
}
function checkFirmNote(data, n, bad) {
  if (!data.firm.staff.some(s => s.name === n.author)) bad(`${n.author} is not on the firm's staff.`);
  if (blank(n.text)) bad('A firm note needs text.');
}
function checkWaiverRequest(data, w, bad) {
  const req = data.requests.find(r => r.request_id === w.request_id);
  if (!req || req.case_id !== w.case_id) bad(`Request item ${w.request_id} is not on case ${w.case_id}.`);
  const st = S.itemState(data, req, w.requested_at);
  if (w.revision !== st.revision.revision) bad(`A waiver request names the current revision of ${w.request_id} (${st.revision.revision}).`);
  if (['accepted', 'waived'].includes(st.base)) bad(`Request item ${w.request_id} is ${st.base} for its current revision.`);
  // A pending request on the item is not a refusal: the new one supersedes it (decision 34).
  return { req, supersedes: S.pendingWaiver(data, w.request_id)?.waiver_request_id ?? null };
}
const changesSomething = (prev, next) => REVISED_FIELDS.some(k => JSON.stringify(prev[k]) !== JSON.stringify(next[k]));

// A review decision, checked against the records as they stood at its time (plan section 2).
function checkDecision(data, d, bad) {
  const req = data.requests.find(r => r.request_id === d.request_id);
  if (!req) bad(`Request item ${d.request_id} does not exist.`);
  const cur = S.currentRevision(req);
  if (!req.revisions.some(r => r.revision === d.revision)) bad(`Request item ${d.request_id} has no revision ${d.revision}.`);
  if (d.revision !== cur.revision) bad(`Revision ${d.revision} of ${d.request_id} is not its current revision (${cur.revision}).`);
  const pending = S.pendingWaiver(data, req.request_id);
  if (d.decision === 'waived') {
    if (d.submission_id !== null) bad('A waived decision names no submission.');
    if (d.waiver_request_id !== (pending ? pending.waiver_request_id : null)) bad(`A waived decision answers the item's pending waiver request (${pending ? pending.waiver_request_id : 'none'}).`);
    return req;
  }
  if (d.waiver_request_id !== null) bad('Only a waived decision answers a waiver request.');
  if (typeof d.note !== 'string' || !d.note.trim()) bad(`An ${d.decision} decision needs a note.`);
  if (d.submission_id === null) bad(`An ${d.decision} decision must name the submission it decides.`);
  const sub = data.submissions.find(s => s.submission_id === d.submission_id);
  if (!sub) bad(`Submission ${d.submission_id} does not exist.`);
  const answer = S.answerOf(sub, req.request_id);
  if (!answer) bad(`Submission ${sub.submission_id} does not answer ${req.request_id}.`);
  if (answer.revision < S.reviewEpoch(req)) bad(`Submission ${sub.submission_id} answers revision ${answer.revision}, which a later revision made inapplicable.`);
  if (ms(sub.submitted_at) > ms(d.decided_at)) bad(`Submission ${sub.submission_id} was stored after the decision time.`);
  if (S.withdrawnIds(data).has(sub.submission_id)) bad(`Submission ${sub.submission_id} was withdrawn.`);
  if (!sub.eligible_for_review) bad(`Submission ${sub.submission_id} was archived after the cutoff and is not eligible for review.`);
  if (req.current_submission_id !== sub.submission_id) bad(`Submission ${sub.submission_id} was superseded for ${req.request_id}.`);
  const off = sub.files.filter(f => !cur.types.includes(f.mime_type));
  if (off.length) bad(`Revision ${cur.revision} of ${req.request_id} accepts ${cur.types.join(', ')}; ${off[0].filename} is ${off[0].mime_type}.`);
  return req;
}
module.exports = { REVISED_FIELDS, sequenced, nextSeq, blank, notClosed, changesSomething, checkDecision, setStatus, setCutoff, setAccess, checkFirmNote, checkWaiverRequest };

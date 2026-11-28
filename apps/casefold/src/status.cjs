'use strict';
// Derived item status. Nothing here is stored: status always follows from the immutable request revisions,
// submissions, withdrawals and review decisions, plus the virtual time for overdue.
const { ms } = require('./util.cjs');

const currentRevision = req => req.revisions[req.revisions.length - 1];
// Reviews and submissions count from the latest revision that invalidated earlier reviews (revision 1 if none).
function reviewEpoch(req) {
  let epoch = 1;
  for (const r of req.revisions) if (r.revision > 1 && r.invalidates_reviews) epoch = r.revision;
  return epoch;
}
// The revision that was current at a given time (revisions are chronological).
function revisionAt(req, at) {
  let found = null;
  for (const r of req.revisions) if (ms(r.created_at) <= ms(at)) found = r;
  return found;
}
const withdrawnIds = data => new Set(data.withdrawals.map(w => w.submission_id));
const answerOf = (sub, requestId) => sub.answers.find(a => a.request_id === requestId) || null;
const answering = (data, requestId) => data.submissions.filter(s => answerOf(s, requestId));
// The submission the firm holds as current for an item: the latest one eligible for review, unless it was
// withdrawn. Superseded submissions are never revived by a withdrawal.
function derivedCurrent(data, requestId) {
  const latest = answering(data, requestId).filter(s => s.eligible_for_review).at(-1);
  return latest && !withdrawnIds(data).has(latest.submission_id) ? latest.submission_id : null;
}
const decisionApplies = (req, d) => d.revision >= reviewEpoch(req);

function itemState(data, req, now) {
  const epoch = reviewEpoch(req), cur = currentRevision(req);
  const sub = req.current_submission_id ? data.submissions.find(s => s.submission_id === req.current_submission_id) : null;
  const counting = sub && answerOf(sub, req.request_id).revision >= epoch ? sub : null;
  const latest = data.decisions.filter(d => d.request_id === req.request_id && d.revision >= epoch).at(-1) || null;
  let base = 'open';
  if (latest && latest.decision === 'waived') base = 'waived';
  else if (counting) base = latest && latest.submission_id === counting.submission_id ? latest.decision : 'received';
  const overdue = !['accepted', 'waived'].includes(base) && cur.due !== null && ms(now) > ms(cur.due);
  return { epoch, revision: cur, base, overdue, status: overdue ? 'overdue' : base, latest, counting };
}

// How one submission stands for one item it answers.
function answerState(data, sub, answer) {
  const req = data.requests.find(r => r.request_id === answer.request_id);
  let state = 'superseded';
  if (withdrawnIds(data).has(sub.submission_id)) state = 'withdrawn';
  else if (!sub.eligible_for_review) state = 'archived';
  else if (req.current_submission_id === sub.submission_id) state = 'current';
  return { state, counts_for_current_revision: state === 'current' && answer.revision >= reviewEpoch(req) };
}
// A waiver request is granted by the waived decision that answered it. Otherwise the first of these, in seq
// order, ends it: a later revision that invalidated reviews or an accepted decision after it (lapsed), or a
// newer waiver request on the same item (superseded, decision 34). With none of them it is pending. Every end
// is terminal: a lapsed request stays lapsed after a later needs_replacement (decision 25), and a superseded
// one is never answered; a later waived decision answers the newest request.
function waiverState(data, w) {
  const granted = data.decisions.find(d => d.waiver_request_id === w.waiver_request_id);
  if (granted) return { state: 'granted', decision_id: granted.decision_id, superseded_by: null };
  const req = data.requests.find(r => r.request_id === w.request_id);
  const ends = [];
  const invalidating = req.revisions.find(r => r.revision > w.revision && r.invalidates_reviews);
  if (invalidating) ends.push({ seq: invalidating.seq, state: 'lapsed', superseded_by: null });
  const accepted = data.decisions.find(d => d.request_id === w.request_id && d.decision === 'accepted' && d.seq > w.seq);
  if (accepted) ends.push({ seq: accepted.seq, state: 'lapsed', superseded_by: null });
  const newer = data.waiver_requests.find(x => x.request_id === w.request_id && x.seq > w.seq);
  if (newer) ends.push({ seq: newer.seq, state: 'superseded', superseded_by: newer.waiver_request_id });
  if (!ends.length) return { state: 'pending', decision_id: null, superseded_by: null };
  const first = ends.reduce((a, b) => (b.seq < a.seq ? b : a));
  return { state: first.state, decision_id: null, superseded_by: first.superseded_by };
}
const pendingWaiver = (data, requestId) => data.waiver_requests.filter(w => w.request_id === requestId).find(w => waiverState(data, w).state === 'pending') || null;
module.exports = { waiverState, pendingWaiver, currentRevision, reviewEpoch, revisionAt, withdrawnIds, answerOf, answering, derivedCurrent, decisionApplies, itemState, answerState };

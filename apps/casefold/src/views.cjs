'use strict';
// Read views: stored records plus fields derived on read. No view changes data.
const { copy } = require('./util.cjs');
const S = require('./status.cjs');
const { policyOf, afterCutoff } = require('./cutoff.cjs');
const { levelOf } = require('./access.cjs');
const ITEM_STATUS = ['open', 'received', 'accepted', 'needs_replacement', 'waived', 'overdue'];
// A record without its stored seq (decision 32): seq orders the history for the replay and is not shown.
const bare = record => { const { seq, ...rest } = copy(record); return rest; };

function itemView(data, req, now) {
  const st = S.itemState(data, req, now);
  return {
    request_id: req.request_id, case_id: req.case_id, group: req.group, current_revision: bare(st.revision),
    revision_count: req.revisions.length, reviews_apply_from_revision: st.epoch, status: st.status, base_status: st.base,
    overdue: st.overdue, current_submission_id: req.current_submission_id, latest_decision_id: st.latest ? st.latest.decision_id : null,
    pending_waiver_request_id: S.pendingWaiver(data, req.request_id)?.waiver_request_id ?? null
  };
}
const requestView = (data, req, now) => ({
  ...itemView(data, req, now), revisions: req.revisions.map(bare),
  waiver_requests: data.waiver_requests.filter(w => w.request_id === req.request_id).map(w => ({ ...bare(w), ...S.waiverState(data, w) }))
});
function caseCore(data, c, now) {
  const { policy, source } = policyOf(data, c);
  return {
    case_id: c.case_id, title: c.title, status: c.status, opened_at: c.opened_at, closed_at: c.closed_at, cutoff: c.cutoff,
    after_cutoff: afterCutoff(c, now), late_submission_policy: policy, policy_source: source, access: levelOf(data, c)
  };
}
const itemsOf = (data, c) => data.requests.filter(r => r.case_id === c.case_id);
function caseSummary(data, c, now) {
  if (levelOf(data, c) === 'none') return { case_id: c.case_id, title: c.title, access: 'none' };
  const counts = Object.fromEntries(ITEM_STATUS.map(s => [s, 0]));
  for (const r of itemsOf(data, c)) counts[S.itemState(data, r, now).status]++;
  return { ...caseCore(data, c, now), items_by_status: counts };
}
const caseView = (data, c, now) => ({ ...caseCore(data, c, now), items: itemsOf(data, c).map(r => itemView(data, r, now)) });
const fileMeta = f => ({ file_id: f.file_id, filename: f.filename, mime_type: f.mime_type, size: f.size, sha256: f.sha256 });
function receipt(data, sub) {
  return {
    receipt_id: sub.receipt_id, case_id: sub.case_id, submission_id: sub.submission_id, submitted_at: sub.submitted_at, actor: sub.actor,
    items: sub.answers.map(a => {
      const req = data.requests.find(r => r.request_id === a.request_id);
      return { request_id: a.request_id, revision: a.revision, title: req.revisions[a.revision - 1].title };
    }),
    files: sub.files.map(fileMeta), standing: sub.standing, eligible_for_review: sub.eligible_for_review
  };
}
function submissionView(data, sub) {
  const w = data.withdrawals.find(x => x.submission_id === sub.submission_id);
  return {
    submission_id: sub.submission_id, receipt_id: sub.receipt_id, case_id: sub.case_id, submitted_at: sub.submitted_at, actor: sub.actor,
    answers: sub.answers.map(a => ({ request_id: a.request_id, revision: a.revision, ...S.answerState(data, sub, a) })),
    files: sub.files.map(fileMeta), standing: sub.standing, eligible_for_review: sub.eligible_for_review,
    withdrawal: w ? { withdrawal_id: w.withdrawal_id, withdrawn_at: w.withdrawn_at, actor: w.actor } : null,
    decision_ids: data.decisions.filter(d => d.submission_id === sub.submission_id).map(d => d.decision_id)
  };
}
function decisionView(data, d) {
  const req = data.requests.find(r => r.request_id === d.request_id);
  return { ...bare(d), applies: S.decisionApplies(req, d) };
}
module.exports = { bare, itemView, requestView, caseSummary, caseView, receipt, submissionView, decisionView, fileMeta };

'use strict';
// Review cutoff and late-submission policy. Standing is computed from the virtual time on every write.
// A case keeps every cutoff it had in cutoff_history, so a seed's standings can be checked exactly.
// casefold.case.cutoff_set appends to that history (src/rules.cjs setCutoff); T15 to T18 test it.
const { fail, ms } = require('./util.cjs');
const policyOf = (data, c) => c.late_submission_policy
  ? { policy: c.late_submission_policy, source: 'case' }
  : { policy: data.firm.late_submission_policy, source: 'firm' };
// The cutoff in force at a time: the latest one set at or before it.
function cutoffAt(c, at) {
  let found = null;
  for (const h of c.cutoff_history) if (ms(h.set_at) <= ms(at)) found = h.cutoff;
  return found;
}
const afterCutoff = (c, now) => c.cutoff !== null && ms(now) > ms(c.cutoff);
// The standing a submission at `at` gets; throws `bad`-style through `onReject` under "reject".
function standingAt(data, c, at, onReject) {
  const cutoff = cutoffAt(c, at);
  if (cutoff === null || ms(at) <= ms(cutoff)) return { standing: 'on_time', eligible_for_review: true };
  const { policy } = policyOf(data, c);
  if (policy === 'reject') return onReject(cutoff);
  if (policy === 'archive_only') return { standing: 'late_archived', eligible_for_review: false };
  return { standing: 'late_for_review', eligible_for_review: true };
}
const standing = (data, c, now) => standingAt(data, c, now,
  cutoff => fail('after_cutoff', `Case ${c.case_id} stopped taking submissions at its review cutoff ${cutoff}.`));
module.exports = { policyOf, cutoffAt, afterCutoff, standingAt, standing };

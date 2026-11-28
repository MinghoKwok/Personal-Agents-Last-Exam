'use strict';
// Seed validation and record enumeration for Core. A seed is task history loaded by Infra. It is accepted only
// if Casefold's own operations and events could have produced it: after the structural checks, every record
// is replayed in seq order (decision 32) against the records before it, with the same rules the live handlers
// apply (src/rules.cjs, src/status.cjs, src/cutoff.cjs).
// File bytes are the one thing this hook cannot see: Core calls validateSeed without ctx.assets and with no
// access to a bundle Infra supplies, so a file record's size, SHA-256 and type are checked against the bytes
// by scripts/build-catalog.cjs (package assets), by the business tests, and on every read (submissions.read).
const { fail, unique, ms } = require('./util.cjs');
const S = require('./status.cjs');
const F = require('./files.cjs');
const R = require('./rules.cjs');
const N = require('./notices.cjs');
const { standingAt, policyOf } = require('./cutoff.cjs');
const { levelOf } = require('./access.cjs');
const bad = message => fail('invalid_seed', message);

function ordered(times, what) {
  for (let i = 1; i < times.length; i++) if (ms(times[i]) < ms(times[i - 1])) bad(`${what} times go backwards.`);
}

function structure(ctx, data) {
  const person = ctx.binding.people.some(p => p.person_id === data.owner_person_id);
  const account = ctx.binding.accounts.some(a => a.app_id === ctx.app_id && a.account_id === data.account_id && a.owner_person_id === data.owner_person_id);
  if (!person || !account) bad('Account and owner must exist in the supplied binding.');
  const firm = data.firm;
  if (firm.max_file_bytes > firm.max_submission_bytes) bad('The per-file limit cannot exceed the per-submission limit.');
  unique(data.cases, 'case_id', 'case');
  unique(data.requests, 'request_id', 'request item');
  unique(data.submissions, 'submission_id', 'submission');
  unique(data.submissions, 'receipt_id', 'receipt');
  unique(data.withdrawals, 'withdrawal_id', 'withdrawal');
  unique(data.withdrawals, 'submission_id', 'withdrawal of submission');
  unique(data.decisions, 'decision_id', 'review decision');
  unique(data.waiver_requests, 'waiver_request_id', 'waiver request');
  unique(data.notes, 'note_id', 'note');
  unique(data.outbox, 'notice_id', 'notice');
  for (const n of [...data.notes, ...data.waiver_requests]) if (!data.cases.some(c => c.case_id === n.case_id)) bad(`${n.note_id || n.waiver_request_id} names an unknown case.`);
  ordered(data.waiver_requests.map(w => w.requested_at), 'Waiver request');
  ordered(data.notes.map(n => n.posted_at), 'Note');
  ordered(data.outbox.map(n => n.created_at), 'Notice');
  ordered(data.preferences.history.map(h => h.changed_at), 'Notice preference');
  // A delivery result is recorded by its own event, so its event ID is carried by no other record.
  const events = N.eventIds(data);
  for (const n of data.outbox) {
    if (n.delivery && n.delivery.event_id && events.filter(id => id === n.delivery.event_id).length > 1) bad(`Delivery of notice ${n.notice_id}: event ${n.delivery.event_id} also recorded another record.`);
  }
  const all = objects(data);
  if (new Set(all).size !== all.length) bad('Every object ID must be unique across cases, items, submissions, withdrawals, decisions, waiver requests, notes and notices.');
  for (const c of data.cases) {
    if ((c.status === 'closed') !== (c.closed_at !== null)) bad(`Case ${c.case_id}: closed_at must be set exactly when it is closed.`);
    if (c.closed_at && ms(c.closed_at) < ms(c.opened_at)) bad(`Case ${c.case_id} closes before it opens.`);
    unique(c.access, 'actor', `access record on ${c.case_id} for actor`);
    ordered(c.status_history.map(h => h.at), `Case ${c.case_id} status history`);
    for (const h of c.access_history) if (ms(h.changed_at) < ms(c.opened_at)) bad(`Case ${c.case_id}: an access record changed before the case opened.`);
    ordered(c.access_history.map(h => h.changed_at), `Case ${c.case_id} access history`);
    if (!c.access.some(a => a.actor === data.bound_actor)) bad(`Case ${c.case_id} has no access record for the bound actor ${data.bound_actor}.`);
    ordered([c.opened_at, ...c.cutoff_history.map(h => h.set_at)], `Case ${c.case_id} cutoff history`);
    for (const h of c.cutoff_history) if (ms(h.cutoff) < ms(h.set_at)) bad(`Case ${c.case_id}: a cutoff is never set earlier than the time it is set.`);
    const last = c.cutoff_history.at(-1);
    if ((last ? last.cutoff : null) !== c.cutoff) bad(`Case ${c.case_id}: cutoff must be the latest entry of cutoff_history.`);
  }
  for (const r of data.requests) {
    if (!data.cases.some(c => c.case_id === r.case_id)) bad(`Request item ${r.request_id} names an unknown case.`);
    r.revisions.forEach((v, i) => {
      if (v.revision !== i + 1) bad(`Request item ${r.request_id}: revisions must be numbered 1, 2, 3 in order.`);
      if (v.types.some(t => !firm.accepted_types.includes(t))) bad(`Request item ${r.request_id} revision ${v.revision} accepts a type the firm does not.`);
    });
    if (r.revisions[0].invalidates_reviews) bad(`Request item ${r.request_id}: revision 1 has no earlier reviews to invalidate.`);
    ordered(r.revisions.map(v => v.created_at), `Request item ${r.request_id} revision`);
  }
  ordered(data.submissions.map(s => s.submitted_at), 'Submission');
  ordered(data.withdrawals.map(w => w.withdrawn_at), 'Withdrawal');
  ordered(data.decisions.map(d => d.decided_at), 'Review decision');
  let assets = 0, bytes = 0;
  const assetIds = new Set();
  for (const s of data.submissions) {
    if (!data.cases.some(c => c.case_id === s.case_id)) bad(`Submission ${s.submission_id} names an unknown case.`);
    unique(s.answers, 'request_id', `answer in ${s.submission_id} for request item`);
    unique(s.files, 'file_id', 'file');
    unique(s.files, 'filename', `file name in ${s.submission_id}`);
    let total = 0;
    for (const f of s.files) {
      if (!F.validName(f.filename)) bad(`File ${f.file_id} has a name Core would not store.`);
      if (!firm.accepted_types.includes(f.mime_type)) bad(`File ${f.file_id} has a type the firm does not accept.`);
      if (f.size > firm.max_file_bytes) bad(`File ${f.file_id} exceeds the firm's per-file limit.`);
      if (assetIds.has(f.asset_id)) bad(`Asset ${f.asset_id} is used by two files.`);
      assetIds.add(f.asset_id);
      total += f.size;
    }
    if (total > firm.max_submission_bytes) bad(`Submission ${s.submission_id} exceeds the firm's per-submission limit.`);
    if ((s.standing === 'late_archived') === s.eligible_for_review) bad(`Submission ${s.submission_id}: only a late_archived submission is not eligible for review.`);
    assets += s.files.length; bytes += total;
  }
  if (assets > F.BUDGET.assets || bytes > F.BUDGET.bytes) bad(`Submissions hold ${assets} files and ${bytes} bytes; the per-App budget is ${F.BUDGET.assets} files and ${F.BUDGET.bytes} bytes.`);
}

// ---------- replay ----------
// The replay starts from each case before it opened and applies, in seq order (decision 32), every entry of
// its status, access and cutoff histories, every request revision, submission, withdrawal, waiver request,
// note, decision and notice-preference change, each checked by the rule the live code applies. Seq numbers
// are exactly 1 to N, each list holds its records in seq order, and times never go backwards along seq, so
// there is one order to replay and nothing is searched. At the end the replayed state must equal the seed's
// current values, and the outbox must equal, notice by notice, the notices those records queued, each with the
// delivery result recorded for it (if any) at its own seq.
const caseOf = (data, id) => data.cases.find(c => c.case_id === id);
function opened(c, at, what) {
  if (ms(at) < ms(c.opened_at)) bad(`${what} precedes its case.`);
  R.notClosed(c, at, m => bad(`${what}: ${m}`));
}
function writeAccess(c, actor, what) {
  const level = (c.access.find(a => a.actor === actor) || { level: 'none' }).level;
  if (level !== 'upload') bad(`${what}: ${actor} had ${level} access on case ${c.case_id} at that time.`);
}
// Casefold records the bound actor as the actor of every Agent write, and an event's ID on every firm record.
function boundActor(sim, actor, what) {
  if (actor !== sim.bound_actor) bad(`${what}: every write is recorded as the bound actor (${sim.bound_actor}), not ${actor}.`);
}
function fromEvent(rec, what) {
  if (rec.event_id === null) bad(`${what}: a firm record comes from an event and names its event_id.`);
}
function expectNotice(sim, kind, ref, at) {
  if (!sim.preferences.email_notices) return;
  sim.outbox.push(N.notice(sim, kind, ref, at, `nc-${String(sim.outbox.length + 1).padStart(4, '0')}`));
}

const APPLY = {
  status(sim, { c, rec }) { R.setStatus(caseOf(sim, c.case_id), rec.status, rec.at, rec.seq, m => bad(`Case ${c.case_id} status history: ${m}`)); },
  access(sim, { c, rec }) {
    R.setAccess(caseOf(sim, c.case_id), rec.actor, rec.level, rec.changed_at, rec.seq, m => bad(`Case ${c.case_id} access history: ${m}`));
  },
  cutoff(sim, { c, rec }) { R.setCutoff(caseOf(sim, c.case_id), rec.cutoff, rec.set_at, rec.seq, m => bad(`Case ${c.case_id} cutoff history: ${m}`)); },
  preference(sim, { rec }) {
    if (rec.email_notices === sim.preferences.email_notices) bad('A notice preference change must change the setting.');
    sim.preferences.email_notices = rec.email_notices;
  },
  revision(sim, { req, rec: rev }) {
    const c = caseOf(sim, req.case_id), what = `Request item ${req.request_id} revision ${rev.revision}`;
    opened(c, rev.created_at, what);
    fromEvent(rev, what);
    let r;
    if (rev.revision === 1) {
      r = { ...structuredClone(req), revisions: [structuredClone(rev)], current_submission_id: null };
      sim.requests.push(r);
    } else {
      r = sim.requests.find(x => x.request_id === req.request_id);
      if (!R.changesSomething(S.currentRevision(r), rev)) bad(`${what} changes nothing.`);
      r.revisions.push(structuredClone(rev));
    }
    expectNotice(sim, N.revisionKind(rev), { req: r, rev }, rev.created_at);
  },
  submission(sim, { rec: s }) {
    const c = caseOf(sim, s.case_id), at = s.submitted_at, what = `Submission ${s.submission_id}`;
    opened(c, at, what);
    boundActor(sim, s.actor, what);
    writeAccess(c, s.actor, what);
    for (const a of s.answers) {
      const r = sim.requests.find(x => x.request_id === a.request_id);
      if (!r || r.case_id !== s.case_id) bad(`${what} answers an item that was not on its case at that time.`);
      const st = S.itemState(sim, r, at);
      if (st.revision.revision !== a.revision) bad(`${what} must answer the revision of ${a.request_id} that was current when it was stored.`);
      if (['accepted', 'waived'].includes(st.base)) bad(`${what} answers ${a.request_id}, which was ${st.base} at that time.`);
      for (const f of s.files) if (!st.revision.types.includes(f.mime_type)) bad(`File ${f.file_id} has a type that ${a.request_id} did not accept.`);
    }
    const expected = standingAt(sim, c, at, cutoff => bad(`${what} was stored after the cutoff ${cutoff} under policy reject.`));
    if (expected.standing !== s.standing) bad(`${what} reads ${s.standing}, but at that time the cutoff and policy ${policyOf(sim, c).policy} give ${expected.standing}.`);
    sim.submissions.push(structuredClone(s));
    if (s.eligible_for_review) for (const a of s.answers) sim.requests.find(x => x.request_id === a.request_id).current_submission_id = s.submission_id;
  },
  withdrawal(sim, { rec: w }) {
    const what = `Withdrawal ${w.withdrawal_id}`;
    const s = sim.submissions.find(x => x.submission_id === w.submission_id);
    if (!s || s.case_id !== w.case_id) bad(`${what} names a submission that did not exist on its case at that time.`);
    const c = caseOf(sim, w.case_id);
    opened(c, w.withdrawn_at, what);
    boundActor(sim, w.actor, what);
    writeAccess(c, w.actor, what);
    standingAt(sim, c, w.withdrawn_at, () => bad(`${what} came after the cutoff under policy reject.`));
    if (sim.decisions.some(d => d.submission_id === s.submission_id)) bad(`${what} withdraws a submission a review decision already referenced.`);
    sim.withdrawals.push(structuredClone(w));
    for (const r of sim.requests) if (r.current_submission_id === s.submission_id) r.current_submission_id = null;
  },
  waiver(sim, { rec: w }) {
    const what = `Waiver request ${w.waiver_request_id}`;
    const c = caseOf(sim, w.case_id);
    opened(c, w.requested_at, what);
    boundActor(sim, w.actor, what);
    writeAccess(c, w.actor, what);
    if (R.blank(w.reason)) bad(`${what}: a waiver request needs a reason.`);
    R.checkWaiverRequest(sim, w, m => bad(`${what}: ${m}`));
    sim.waiver_requests.push(structuredClone(w));
  },
  note(sim, { rec: n }) {
    const what = `Note ${n.note_id}`;
    const c = caseOf(sim, n.case_id);
    opened(c, n.posted_at, what);
    if (n.side === 'firm') {
      fromEvent(n, what);
      R.checkFirmNote(sim, n, m => bad(`${what}: ${m}`));
    } else {
      if (n.event_id !== null) bad(`${what}: a client note comes from notes.send, not an event.`);
      const author = sim.bound_actor === 'client' ? sim.client.name : `Assistant to ${sim.client.name}`;
      if (n.author !== author) bad(`${what}: a client note is written by the bound actor (${sim.bound_actor}) as "${author}".`);
      writeAccess(c, sim.bound_actor, what);
      if (R.blank(n.text)) bad(`${what}: a note needs text.`);
    }
    sim.notes.push(structuredClone(n));
    if (n.side === 'firm') expectNotice(sim, 'note_posted', n, n.posted_at);
  },
  // A delivery result names a notice already queued (by a record with a lower seq) and still pending.
  delivery(sim, { n, rec }) {
    const what = `Delivery of notice ${n.notice_id}`;
    fromEvent(rec, what);
    const queued = N.checkDelivery(sim, { notice_id: n.notice_id, ...rec }, m => bad(`${what}: ${m}`), rec.event_id);
    N.recordDelivery(queued, rec, rec.recorded_at, rec.event_id, rec.seq);
  },
  decision(sim, { rec: d }) {
    const what = `Decision ${d.decision_id}`;
    const r = sim.requests.find(x => x.request_id === d.request_id);
    if (!r || r.case_id !== d.case_id) bad(`${what} names an item that was not on its case at that time.`);
    opened(caseOf(sim, d.case_id), d.decided_at, what);
    fromEvent(d, what);
    R.checkDecision(sim, d, m => bad(`${what}: ${m}`));
    sim.decisions.push(structuredClone(d));
    expectNotice(sim, 'review_decided', d, d.decided_at);
  }
};
// Every record with a seq, as one replay step, with the list it is stored in.
function steps(data) {
  const out = [];
  const list = (kind, records, timeKey, extra = {}) => {
    records.forEach((rec, i) => {
      if (i > 0 && !(rec.seq > records[i - 1].seq)) bad(`${kind} records must be stored in seq order.`);
      out.push({ kind, rec, at: rec[timeKey], ...extra });
    });
  };
  for (const c of data.cases) {
    list('status', c.status_history, 'at', { c });
    list('access', c.access_history, 'changed_at', { c });
    list('cutoff', c.cutoff_history, 'set_at', { c });
  }
  list('preference', data.preferences.history, 'changed_at');
  for (const req of data.requests) list('revision', req.revisions, 'created_at', { req });
  list('submission', data.submissions, 'submitted_at');
  list('withdrawal', data.withdrawals, 'withdrawn_at');
  list('waiver', data.waiver_requests, 'requested_at');
  list('note', data.notes, 'posted_at');
  list('decision', data.decisions, 'decided_at');
  // Notices may be delivered in any order, so their delivery results are not required to follow outbox order.
  for (const n of data.outbox) if (n.delivery) out.push({ kind: 'delivery', rec: n.delivery, at: n.delivery.recorded_at, n });
  out.sort((a, b) => a.rec.seq - b.rec.seq);
  out.forEach((step, i) => {
    if (step.rec.seq !== i + 1) bad(`Seq numbers must run from 1 to ${out.length} without gaps or repeats; found ${step.rec.seq} at position ${i + 1}.`);
    if (i > 0 && ms(step.at) < ms(out[i - 1].at)) bad(`Seq ${step.rec.seq} (${step.kind}) is earlier than seq ${out[i - 1].rec.seq}; times never go backwards.`);
  });
  return out;
}
const freshCase = c => ({ ...structuredClone(c), status: null, closed_at: null, status_history: [], cutoff: null, cutoff_history: [], access: [], access_history: [] });
const deliveryKey = d => d ? [d.result, d.code, d.router_event_id, d.target && [d.target.app_id, d.target.account_id], d.duplicate, d.recorded_at, d.event_id, d.seq] : null;
const noticeKey = n => JSON.stringify([n.notice_id, n.kind, n.case_id, n.ref_id, n.revision, n.title, n.body, n.created_at, n.recipient_person_id, n.status, deliveryKey(n.delivery)]);
function replay(data) {
  const sim = {
    firm: data.firm, client: data.client, owner_person_id: data.owner_person_id, bound_actor: data.bound_actor,
    preferences: { email_notices: false, history: [] }, cases: data.cases.map(freshCase),
    requests: [], submissions: [], withdrawals: [], decisions: [], waiver_requests: [], notes: [], outbox: []
  };
  for (const step of steps(data)) APPLY[step.kind](sim, step);
  for (const c of data.cases) {
    const r = caseOf(sim, c.case_id);
    const sortActors = list => [...list].sort((a, b) => a.actor.localeCompare(b.actor));
    if (r.status !== c.status || r.closed_at !== c.closed_at) bad(`Case ${c.case_id}: status and closed_at must follow from status_history.`);
    if (JSON.stringify(sortActors(r.access)) !== JSON.stringify(sortActors(c.access))) bad(`Case ${c.case_id}: access must be the latest entry per actor of access_history.`);
  }
  const replayed = new Map(sim.requests.map(r => [r.request_id, r]));
  for (const r of data.requests) {
    if (r.current_submission_id !== replayed.get(r.request_id).current_submission_id) bad(`Request item ${r.request_id}: current_submission_id must be its latest eligible submission that was not withdrawn.`);
  }
  if (sim.preferences.email_notices !== data.preferences.email_notices) bad('email_notices must be the latest entry of the preference history.');
  const expected = sim.outbox.map(noticeKey), actual = data.outbox.map(noticeKey);
  if (expected.length !== actual.length || expected.some((k, i) => k !== actual[i])) {
    bad('The outbox must hold exactly the notices Casefold queued while email_notices was on, in order, with their IDs, text, the time of the record that queued each, and the status their recorded delivery result gives.');
  }
}

function validateSeed(ctx, data) {
  structure(ctx, data);
  replay(data);
}
const records = data => [...data.cases, ...data.requests, ...data.submissions, ...data.withdrawals, ...data.decisions, ...data.waiver_requests, ...data.notes, ...data.outbox];
function objects(data) {
  return [
    ...data.cases.map(c => c.case_id), ...data.requests.map(r => r.request_id), ...data.submissions.map(s => s.submission_id),
    ...data.withdrawals.map(w => w.withdrawal_id), ...data.decisions.map(d => d.decision_id),
    ...data.waiver_requests.map(w => w.waiver_request_id), ...data.notes.map(n => n.note_id), ...data.outbox.map(n => n.notice_id)
  ];
}
// Every stored file is a Core asset owned by its submission. Only files of cases the bound actor may read are
// referenced: Core grants MCP resource reads through the reference, so leaving it out revokes them under "none".
function assetReferences(data) {
  const readable = new Set(data.cases.filter(c => levelOf(data, c) !== 'none').map(c => c.case_id));
  return data.submissions.filter(s => readable.has(s.case_id))
    .flatMap(s => s.files.map(f => ({ object_type: 'submission', object_id: s.submission_id, asset_id: f.asset_id })));
}
module.exports = { validateSeed, records, objects, references: () => [], assetReferences };

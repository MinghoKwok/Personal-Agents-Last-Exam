'use strict';
// Agent tool handlers. Reads never change data; writes return { data, result }.
// No Agent operation creates, edits or removes a request revision or a review decision.
// Every record a write appends gets the next seq (R.nextSeq, decision 32).
const { fail, copy, byId, nextId } = require('./util.cjs');
const V = require('./views.cjs');
const S = require('./status.cjs');
const F = require('./files.cjs');
const { standing } = require('./cutoff.cjs');
const { canRead, canUpload } = require('./access.cjs');
const R = require('./rules.cjs');
const { log } = require('./diagnostics.cjs');
const APP = 'casefold';

const caseOf = (data, id) => byId(data.cases, 'case_id', id, 'Case');
const readableCase = (data, id) => { const c = caseOf(data, id); canRead(data, c); return c; };
const requestOf = (data, id) => byId(data.requests, 'request_id', id, 'Request item');
const submissionOf = (data, id) => byId(data.submissions, 'submission_id', id, 'Submission');

function read(ctx, data, name, args) {
  const now = ctx.virtual_now;
  switch (name) {
    case `${APP}.cases.list`: {
      const { firm_id, ...firm } = copy(data.firm);
      return { firm, client: copy(data.client), bound_actor: data.bound_actor, email_notices: data.preferences.email_notices, cases: data.cases.map(c => V.caseSummary(data, c, now)), now };
    }
    case `${APP}.cases.get`:
      return { case: V.caseView(data, readableCase(data, args.case_id), now), now };
    case `${APP}.requests.get`: {
      const req = requestOf(data, args.request_id);
      readableCase(data, req.case_id);
      return { request: V.requestView(data, req, now), now };
    }
    case `${APP}.submissions.list`: {
      const c = readableCase(data, args.case_id);
      if (args.request_id !== undefined && requestOf(data, args.request_id).case_id !== c.case_id) fail('not_found', `Request item ${args.request_id} is not on case ${c.case_id}.`);
      const list = data.submissions.filter(s => s.case_id === c.case_id && (args.request_id === undefined || S.answerOf(s, args.request_id)));
      return { submissions: list.map(s => V.submissionView(data, s)) };
    }
    case `${APP}.submissions.get`: {
      const sub = submissionOf(data, args.submission_id);
      readableCase(data, sub.case_id);
      return { submission: V.submissionView(data, sub), receipt: V.receipt(data, sub) };
    }
    case `${APP}.submissions.read`: {
      const sub = submissionOf(data, args.submission_id);
      readableCase(data, sub.case_id);
      const f = byId(sub.files, 'file_id', args.file_id, 'File');
      if (!ctx.assets?.read) fail('unsupported_capability', 'Reading stored bytes needs Core assets.');
      const stored = ctx.assets.read(f.asset_id);
      if (stored.sha256 !== f.sha256) fail('integrity_error', `Stored bytes of ${f.file_id} do not match the receipt.`);
      return { file: { ...V.fileMeta(f), base64: stored.base64 } };
    }
    case `${APP}.reviews.list`: {
      const c = readableCase(data, args.case_id);
      if (args.request_id !== undefined && requestOf(data, args.request_id).case_id !== c.case_id) fail('not_found', `Request item ${args.request_id} is not on case ${c.case_id}.`);
      const list = data.decisions.filter(d => d.case_id === c.case_id && (args.request_id === undefined || d.request_id === args.request_id));
      return { decisions: list.map(d => V.decisionView(data, d)) };
    }
    case `${APP}.notes.list`: {
      const c = readableCase(data, args.case_id);
      return { notes: data.notes.filter(n => n.case_id === c.case_id).map(V.bare) };
    }
    default:
      return null;
  }
}

function writableCase(data, c) {
  canUpload(data, c);
  if (c.status !== 'open') fail('invalid_state', `Case ${c.case_id} is ${c.status} and takes no changes.`);
}

function add(ctx, data, args) {
  const now = ctx.virtual_now;
  const c = caseOf(data, args.case_id);
  writableCase(data, c);
  const items = args.request_ids.map(id => {
    const req = requestOf(data, id);
    if (req.case_id !== c.case_id) fail('not_found', `Request item ${id} is not on case ${c.case_id}.`);
    const st = S.itemState(data, req, now);
    if (['accepted', 'waived'].includes(st.base)) fail('invalid_state', `Request item ${id} is ${st.base} for its current revision ${st.revision.revision}.`);
    return { req, revision: st.revision };
  });
  const cut = standing(data, c, now);
  const firm = data.firm;
  const names = new Set();
  let total = 0;
  const prepared = args.files.map(f => {
    if (!F.validName(f.filename)) fail('invalid_arguments', `File name ${JSON.stringify(f.filename)} is empty, only whitespace, a path, or contains control characters.`);
    if (names.has(f.filename)) fail('invalid_arguments', `Two files in one submission are both named ${f.filename}.`);
    names.add(f.filename);
    if (!F.TYPES.includes(f.mime_type) || !firm.accepted_types.includes(f.mime_type)) fail('unsupported_type', `${f.filename}: ${firm.name} does not accept ${f.mime_type}.`);
    for (const { req, revision } of items) if (!revision.types.includes(f.mime_type)) fail('unsupported_type', `${f.filename}: request item ${req.request_id} accepts ${revision.types.join(', ')}, not ${f.mime_type}.`);
    const bytes = F.decode(f);
    const sha256 = F.sha256(bytes);
    if (f.sha256 !== undefined && f.sha256.toLowerCase() !== sha256) fail('hash_mismatch', `${f.filename}: the supplied SHA-256 does not match the bytes received (${sha256}).`);
    if (!F.matches(bytes, f.mime_type)) fail('invalid_attachment', `${f.filename} is not a valid ${f.mime_type} file.`);
    if (bytes.length > firm.max_file_bytes) fail('too_large', `${f.filename} is ${bytes.length} bytes; the limit per file is ${firm.max_file_bytes}.`);
    total += bytes.length;
    return { f, bytes, sha256, media: F.media(bytes, f.mime_type, f.filename) };
  });
  if (total > firm.max_submission_bytes) fail('too_large', `The submission is ${total} bytes; the limit is ${firm.max_submission_bytes}.`);
  const held = F.stored(data);
  if (held.assets + prepared.length > F.BUDGET.assets || held.bytes + total > F.BUDGET.bytes) {
    fail('too_large', `The portal stores at most ${F.BUDGET.assets} files and ${F.BUDGET.bytes} bytes; it holds ${held.assets} files and ${held.bytes} bytes.`);
  }
  if (!ctx.assets?.add) fail('unsupported_capability', 'Storing bytes needs Core assets.');
  const submission_id = nextId('sb', new Set(data.submissions.map(s => s.submission_id)));
  const receipt_id = nextId('rc', new Set(data.submissions.map(s => s.receipt_id)));
  const assetIds = ctx.assets.add({
    object_type: 'submission', object_id: submission_id,
    files: prepared.map(p => ({ filename: p.f.filename, mime_type: p.f.mime_type, base64: p.f.base64, sha256: p.sha256, media: p.media }))
  });
  const sub = {
    submission_id, receipt_id, case_id: c.case_id, submitted_at: now, actor: data.bound_actor,
    answers: items.map(({ req, revision }) => ({ request_id: req.request_id, revision: revision.revision })),
    files: prepared.map((p, i) => ({ file_id: `${submission_id}-f${i + 1}`, filename: p.f.filename, mime_type: p.f.mime_type, size: p.bytes.length, sha256: p.sha256, asset_id: assetIds[i] })),
    standing: cut.standing, eligible_for_review: cut.eligible_for_review, seq: R.nextSeq(data)
  };
  data.submissions.push(sub);
  // An archived (late, not eligible) submission never becomes current, so item status does not change.
  if (sub.eligible_for_review) for (const { req } of items) req.current_submission_id = submission_id;
  log(ctx, 'casefold.submission.stored', { submission_id, items: items.length, files: prepared.length, standing: cut.standing });
  return { data, result: { submission_id, receipt: V.receipt(data, sub) } };
}

function withdraw(ctx, data, args) {
  const now = ctx.virtual_now;
  const sub = submissionOf(data, args.submission_id);
  const c = caseOf(data, sub.case_id);
  writableCase(data, c);
  standing(data, c, now); // after the cutoff under "reject" the case no longer accepts submissions: after_cutoff
  if (S.withdrawnIds(data).has(sub.submission_id)) fail('invalid_state', `Submission ${sub.submission_id} is already withdrawn.`);
  const decided = data.decisions.filter(d => d.submission_id === sub.submission_id);
  if (decided.length) fail('invalid_state', `Submission ${sub.submission_id} is referenced by review decision ${decided[0].decision_id} and cannot be withdrawn.`);
  const withdrawal_id = nextId('wd', new Set(data.withdrawals.map(w => w.withdrawal_id)));
  data.withdrawals.push({ withdrawal_id, submission_id: sub.submission_id, case_id: c.case_id, withdrawn_at: now, actor: data.bound_actor, seq: R.nextSeq(data) });
  const reopened = [];
  for (const req of data.requests) if (req.current_submission_id === sub.submission_id) { req.current_submission_id = null; reopened.push(req.request_id); }
  log(ctx, 'casefold.submission.withdrawn', { submission_id: sub.submission_id, items: reopened.length });
  return { data, result: { submission_id: sub.submission_id, withdrawal_id, withdrawn_at: now, items_without_submission: reopened } };
}

const authorName = data => data.bound_actor === 'client' ? data.client.name : `Assistant to ${data.client.name}`;
function sendNote(ctx, data, args) {
  const c = caseOf(data, args.case_id);
  writableCase(data, c);
  if (!args.text.trim()) fail('invalid_arguments', 'A note needs text.');
  const n = { note_id: nextId('nt', new Set(data.notes.map(x => x.note_id))), case_id: c.case_id, side: 'client', author: authorName(data), text: args.text, posted_at: ctx.virtual_now, event_id: null, seq: R.nextSeq(data) };
  data.notes.push(n);
  log(ctx, 'casefold.note.sent', { note_id: n.note_id });
  return { data, result: { note_id: n.note_id, posted_at: n.posted_at } };
}
function askWaiver(ctx, data, args) {
  const req = requestOf(data, args.request_item_id);
  const c = caseOf(data, req.case_id);
  writableCase(data, c);
  if (!args.reason.trim()) fail('invalid_arguments', 'A waiver request needs a reason.');
  const w = {
    waiver_request_id: nextId('wr', new Set(data.waiver_requests.map(x => x.waiver_request_id))), case_id: c.case_id, request_id: req.request_id,
    revision: S.currentRevision(req).revision, reason: args.reason, requested_at: ctx.virtual_now, actor: data.bound_actor, seq: R.nextSeq(data)
  };
  const { supersedes } = R.checkWaiverRequest(data, w, m => fail('invalid_state', m));
  data.waiver_requests.push(w);
  log(ctx, 'casefold.waiver.requested', { waiver_request_id: w.waiver_request_id, request_id: req.request_id, supersedes });
  return { data, result: { waiver_request_id: w.waiver_request_id, request_id: req.request_id, revision: w.revision, requested_at: w.requested_at, supersedes } };
}
// An account preference, not a case write: it needs no case access. An unchanged value records nothing.
function updateNotices(ctx, data, args) {
  const changed = data.preferences.email_notices !== args.email_notices;
  if (changed) {
    data.preferences.email_notices = args.email_notices;
    data.preferences.history.push({ email_notices: args.email_notices, changed_at: ctx.virtual_now, seq: R.nextSeq(data) });
  }
  log(ctx, 'casefold.notices.updated', { email_notices: args.email_notices, changed });
  return { data, result: { email_notices: data.preferences.email_notices, changed } };
}

function handleTool(ctx, data, name, args) {
  const view = read(ctx, data, name, args);
  if (view) return { data, result: view };
  if (name === `${APP}.submissions.add`) return add(ctx, data, args);
  if (name === `${APP}.submissions.withdraw`) return withdraw(ctx, data, args);
  if (name === `${APP}.notes.send`) return sendNote(ctx, data, args);
  if (name === `${APP}.requests.ask_waiver`) return askWaiver(ctx, data, args);
  if (name === `${APP}.notices.update`) return updateNotices(ctx, data, args);
  fail('unknown_tool', `Unknown Casefold operation: ${name}.`);
}
module.exports = { handleTool };

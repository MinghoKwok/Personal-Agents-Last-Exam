'use strict';
// Generates tools.json, schemas/seed.schema.json, schemas/events.schema.json, app.json event_types, the
// operation, event and messaging lists in contribution/contribution.json and the copy of Mail's wire schema
// (schemas/mail-router-message.schema.json) from one set of definitions.
// Run: node examples/build-contracts.cjs        (write)
//      node examples/build-contracts.cjs --check (fail on drift)
const fs = require('node:fs');
const path = require('node:path');
const APP = 'casefold';
const root = path.resolve(__dirname, '..');

// ---------- primitives ----------
const id = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$' };
const time = { type: 'string', format: 'date-time' };
const text = (max = 4000) => ({ type: 'string', minLength: 1, maxLength: max });
const nullable = s => ({ anyOf: [s, { type: 'null' }] });
const arr = (s, extra = {}) => ({ type: 'array', items: s, ...extra });
const obj = (properties, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const int = (minimum = 0, maximum) => ({ type: 'integer', minimum, ...(maximum === undefined ? {} : { maximum }) });
const sha256 = { type: 'string', pattern: '^[0-9a-f]{64}$' };
const version = obj({ epoch: int(1), revision: int(0) });
// Every record Casefold appends is stored with `seq`, its position in the instance's history (decision 32).
// Read views leave it out.
const seq = int(1);
const stored = record => obj({ ...record.properties, seq });

// ---------- vocabulary ----------
// File types in v1: the formats Core's asset layer validates (plan, section 3).
const TYPES = ['application/pdf', 'text/plain', 'image/png', 'image/jpeg'];
const POLICIES = ['reject', 'archive_only', 'accept_for_review'];
const ACTORS = ['client', 'assistant'];
const ACCESS = ['upload', 'view', 'none'];
const CASE_STATUS = ['open', 'closed'];
const BASE_STATUS = ['open', 'received', 'accepted', 'needs_replacement', 'waived'];
const ITEM_STATUS = [...BASE_STATUS, 'overdue'];
const STANDING = ['on_time', 'late_for_review', 'late_archived'];
const DECISIONS = ['accepted', 'needs_replacement', 'waived'];
const ANSWER_STATE = ['current', 'superseded', 'withdrawn', 'archived'];
const WAIVER_STATE = ['pending', 'granted', 'lapsed', 'superseded'];
// `activity` is the kind of a notice withheld under access none (decision 33): it names no record.
const NOTICE_KINDS = ['request_added', 'request_revised', 'review_decided', 'note_posted', 'activity'];
// Messaging's result for one publish, and the notice status it leaves (src/notices.cjs, DELIVERY_STATUS).
const DELIVERY_RESULTS = ['committed', 'rejected', 'unknown', 'halted'];
const NOTICE_STATUS = ['pending_delivery', 'delivered', 'delivery_failed', 'delivery_unknown'];
const type = { enum: TYPES };

// ---------- business records (seed) ----------
const staff = obj({ name: text(120), role: text(120) });
const firm = obj({
  firm_id: id, name: text(160), kind: { enum: ['accountant', 'attorney', 'lender', 'landlord', 'other'] }, time_zone: text(64),
  staff: arr(staff), accepted_types: arr(type, { minItems: 1, uniqueItems: true }),
  max_file_bytes: int(1, 1048576), max_submission_bytes: int(1, 1048576), late_submission_policy: { enum: POLICIES }
});
const client = obj({ name: text(160) });
// One access record per actor on each case: the current level, changed by casefold.access.changed. Every change,
// the first one included, is kept in access_history; status and cutoff keep their histories the same way.
const access = obj({ actor: { enum: ACTORS }, level: { enum: ACCESS }, changed_at: time, seq });
const caseRecord = obj({
  case_id: id, title: text(200), status: { enum: CASE_STATUS }, opened_at: time, closed_at: nullable(time),
  status_history: arr(obj({ status: { enum: CASE_STATUS }, at: time, seq }), { minItems: 1 }),
  cutoff: nullable(time), cutoff_history: arr(obj({ cutoff: time, set_at: time, seq })),
  late_submission_policy: nullable({ enum: POLICIES }), access: arr(access, { minItems: 1 }), access_history: arr(access, { minItems: 1 })
});
// An immutable request revision. Revision 1 never invalidates anything; a later one says whether it does.
// Firm records (revisions, decisions, firm notes) name the event that created them.
const revision = obj({
  revision: int(1), created_at: time, title: text(200), instructions: nullable(text(2000)),
  types: arr(type, { minItems: 1, uniqueItems: true }), due: nullable(time), required: { type: 'boolean' },
  invalidates_reviews: { type: 'boolean' }, event_id: id
});
const request = obj({
  request_id: id, case_id: id, group: nullable(text(120)), revisions: arr(stored(revision), { minItems: 1 }),
  current_submission_id: nullable(id)
});
const fileRecord = obj({ file_id: id, filename: text(160), mime_type: type, size: int(1), sha256, asset_id: id });
const answer = obj({ request_id: id, revision: int(1) });
const submission = obj({
  submission_id: id, receipt_id: id, case_id: id, submitted_at: time, actor: { enum: ACTORS },
  answers: arr(answer, { minItems: 1 }), files: arr(fileRecord, { minItems: 1, maxItems: 8 }),
  standing: { enum: STANDING }, eligible_for_review: { type: 'boolean' }, seq
});
const withdrawal = obj({ withdrawal_id: id, submission_id: id, case_id: id, withdrawn_at: time, actor: { enum: ACTORS }, seq });
const decision = obj({
  decision_id: id, case_id: id, request_id: id, revision: int(1), submission_id: nullable(id),
  decision: { enum: DECISIONS }, note: nullable(text(2000)), decided_at: time, event_id: id,
  waiver_request_id: nullable(id)
});
const note = obj({ note_id: id, case_id: id, side: { enum: ['client', 'firm'] }, author: text(160), text: text(4000), posted_at: time, event_id: nullable(id) });
const waiverRequest = obj({ waiver_request_id: id, case_id: id, request_id: id, revision: int(1), reason: text(2000), requested_at: time, actor: { enum: ACTORS } });
const preferences = obj({ email_notices: { type: 'boolean' }, history: arr(obj({ email_notices: { type: 'boolean' }, changed_at: time, seq })) });
// Plain-text notices queued while email_notices is on. Title, body and time are frozen, so the publisher
// (src/publisher.cjs) sends identical bytes on every attempt. A notice is pending_delivery until Infra records
// its one Messaging result (casefold.notice.delivery_recorded), stored as `delivery` with its own seq.
const target = obj({ app_id: id, account_id: id });
const deliveryResult = {
  result: { enum: DELIVERY_RESULTS }, code: nullable(text(80)), router_event_id: nullable(id), target: nullable(target), duplicate: { type: 'boolean' }
};
const delivery = obj({ ...deliveryResult, recorded_at: time, event_id: id, seq });
const notice = obj({
  notice_id: id, kind: { enum: NOTICE_KINDS }, case_id: id, ref_id: nullable(id), revision: nullable(int(1)), title: text(300), body: text(8000),
  created_at: time, recipient_person_id: id, status: { enum: NOTICE_STATUS }, delivery
}, ['notice_id', 'kind', 'case_id', 'ref_id', 'revision', 'title', 'body', 'created_at', 'recipient_person_id', 'status']);
const seed = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  ...obj({
    account_id: id, owner_person_id: id, bound_actor: { enum: ACTORS }, firm, client,
    preferences, cases: arr(caseRecord), requests: arr(request), submissions: arr(submission), withdrawals: arr(withdrawal),
    decisions: arr(stored(decision)), waiver_requests: arr(stored(waiverRequest)), notes: arr(stored(note)), outbox: arr(notice)
  })
};

// ---------- read views (derived fields added on read) ----------
const { firm_id: _firmId, ...firmViewProps } = firm.properties;
const firmView = obj(firmViewProps);
const statusCounts = obj(Object.fromEntries(ITEM_STATUS.map(s => [s, int(0)])));
const itemProps = {
  request_id: id, case_id: id, group: nullable(text(120)), current_revision: revision, revision_count: int(1),
  reviews_apply_from_revision: int(1), status: { enum: ITEM_STATUS }, base_status: { enum: BASE_STATUS }, overdue: { type: 'boolean' },
  current_submission_id: nullable(id), latest_decision_id: nullable(id), pending_waiver_request_id: nullable(id)
};
const itemView = obj(itemProps);
const waiverView = obj({ ...waiverRequest.properties, state: { enum: WAIVER_STATE }, decision_id: nullable(id), superseded_by: nullable(id) });
const requestView = obj({ ...itemProps, revisions: arr(revision), waiver_requests: arr(waiverView) });
const caseCore = {
  case_id: id, title: text(200), status: { enum: CASE_STATUS }, opened_at: time, closed_at: nullable(time), cutoff: nullable(time),
  after_cutoff: { type: 'boolean' }, late_submission_policy: { enum: POLICIES }, policy_source: { enum: ['case', 'firm'] }, access: { enum: ACCESS }
};
// Under access "none" a case is listed with its ID, title and the access level only.
const caseSummary = { anyOf: [obj({ ...caseCore, items_by_status: statusCounts }), obj({ case_id: id, title: text(200), access: { const: 'none' } })] };
const caseView = obj({ ...caseCore, items: arr(itemView) });
const fileMeta = obj({ file_id: id, filename: text(160), mime_type: type, size: int(1), sha256 });
const receipt = obj({
  receipt_id: id, case_id: id, submission_id: id, submitted_at: time, actor: { enum: ACTORS },
  items: arr(obj({ request_id: id, revision: int(1), title: text(200) }), { minItems: 1 }), files: arr(fileMeta, { minItems: 1 }),
  standing: { enum: STANDING }, eligible_for_review: { type: 'boolean' }
});
const submissionView = obj({
  submission_id: id, receipt_id: id, case_id: id, submitted_at: time, actor: { enum: ACTORS },
  answers: arr(obj({ request_id: id, revision: int(1), state: { enum: ANSWER_STATE }, counts_for_current_revision: { type: 'boolean' } })),
  files: arr(fileMeta), standing: { enum: STANDING }, eligible_for_review: { type: 'boolean' },
  withdrawal: nullable(obj({ withdrawal_id: id, withdrawn_at: time, actor: { enum: ACTORS } })), decision_ids: arr(id)
});
const decisionView = obj({ ...decision.properties, applies: { type: 'boolean' } });
const fileInput = obj({
  filename: text(160), mime_type: { type: 'string', minLength: 1, maxLength: 200 },
  base64: { type: 'string', minLength: 4, maxLength: 1398104 }, sha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' }
}, ['filename', 'mime_type', 'base64']);

// ---------- tools ----------
const writeInput = (props, required) => obj({ expected_version: version, request_id: id, ...props }, ['expected_version', 'request_id', ...required]);
const readOut = props => obj({ status: { const: 'ok' }, app_id: { const: APP }, version, ...props });
const writeOut = props => {
  const o = obj({ status: { const: 'committed' }, app_id: { const: APP }, version, ...props });
  o.properties.duplicate = { type: 'boolean' };
  return o;
};
const tool = (name, description, read_only, inputSchema, outputSchema) =>
  ({ name: `${APP}.${name}`, description, read_only, scope: `${APP}.${name}`, resource_target: 'current account', inputSchema, outputSchema });

const tools = [
  tool('cases.list', 'List the client\'s cases with the firm, status, review cutoff, the effective late-submission policy, your access and a count of request items by status. A case you have no access to shows only its ID, title and access. Read-only.', true,
    obj({}, []), readOut({ firm: firmView, client, bound_actor: { enum: ACTORS }, email_notices: { type: 'boolean' }, cases: arr(caseSummary), now: time })),
  tool('cases.get', 'Read one case: status, review cutoff, late-submission policy, your access, and each request item with its current revision and derived status (open, received, accepted, needs_replacement, waived; overdue when past due and not accepted or waived). Read-only.', true,
    obj({ case_id: id }), readOut({ case: caseView, now: time })),
  tool('requests.get', 'Read one request item with every revision the firm made, its current revision and derived status. Read-only.', true,
    obj({ request_id: id }), readOut({ request: requestView, now: time })),
  tool('submissions.list', 'List every submission on a case, optionally for one request item, including superseded, withdrawn and archived ones. Read-only.', true,
    obj({ case_id: id, request_id: id }, ['case_id']), readOut({ submissions: arr(submissionView) })),
  tool('submissions.get', 'Read one submission with its receipt: items and revisions answered, filenames, sizes, the SHA-256 Casefold computed, cutoff standing and time. Read-only.', true,
    obj({ submission_id: id }), readOut({ submission: submissionView, receipt })),
  tool('submissions.read', 'Read back the stored bytes of one file of a submission, as base64 with its size and SHA-256. Read-only.', true,
    obj({ submission_id: id, file_id: id }), readOut({ file: obj({ ...fileMeta.properties, base64: { type: 'string' } }) })),
  tool('reviews.list', 'List the firm\'s review decisions on a case, optionally for one request item. Decisions are never edited; applies is false for a decision that a later request revision made inapplicable. Read-only.', true,
    obj({ case_id: id, request_id: id }, ['case_id']), readOut({ decisions: arr(decisionView) })),
  tool('submissions.add', 'Submit one to eight files that answer one or more request items of a case. Casefold stores the bytes, computes each file\'s size and SHA-256 (a supplied sha256 is only checked against them) and returns a receipt. A new submission for an item supersedes the earlier one for that item only.', false,
    writeInput({ case_id: id, request_ids: arr(id, { minItems: 1, maxItems: 20, uniqueItems: true }), files: arr(fileInput, { minItems: 1, maxItems: 8 }) }, ['case_id', 'request_ids', 'files']),
    writeOut({ submission_id: id, receipt })),
  tool('submissions.withdraw', 'Withdraw a submission that no review decision references yet, while the case accepts submissions. The submission and its bytes stay readable, marked withdrawn.', false,
    writeInput({ submission_id: id }, ['submission_id']), writeOut({ submission_id: id, withdrawal_id: id, withdrawn_at: time, items_without_submission: arr(id) })),
  tool('notes.list', 'List the notes on a case from both sides, oldest first. A note never changes an item\'s status. Read-only.', true,
    obj({ case_id: id }), readOut({ notes: arr(note) })),
  tool('notes.send', 'Send a note to the firm on a case. A note never changes an item\'s status.', false,
    writeInput({ case_id: id, text: text(4000) }, ['case_id', 'text']), writeOut({ note_id: id, posted_at: time })),
  tool('requests.ask_waiver', 'Ask the firm to waive a request item (request_item_id; request_id is the retry key, as on every write), with a reason. The firm answers by a review decision; until then the request reads pending. A new request on an item replaces its pending one, which then reads superseded (supersedes names it).', false,
    writeInput({ request_item_id: id, reason: text(2000) }, ['request_item_id', 'reason']), writeOut({ waiver_request_id: id, request_id: id, revision: int(1), requested_at: time, supersedes: nullable(id) })),
  tool('notices.update', 'Turn plain-text email notices on or off for new and revised requests, review decisions and firm notes.', false,
    writeInput({ email_notices: { type: 'boolean' } }, ['email_notices']), writeOut({ email_notices: { type: 'boolean' }, changed: { type: 'boolean' } }))
];

// ---------- events ----------
const event = (operation, payload) => obj({ event_id: id, at: time, operation: { const: operation }, payload });
const events = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  anyOf: [
    event(`${APP}.request.added`, obj({
      case_id: id, request_id: id, title: text(200), types: arr(type, { minItems: 1, uniqueItems: true }), due: nullable(time), required: { type: 'boolean' },
      instructions: nullable(text(2000)), group: nullable(text(120))
    }, ['case_id', 'request_id', 'title', 'types', 'due', 'required'])),
    event(`${APP}.request.revised`, obj({
      request_id: id,
      changes: obj({ title: text(200), instructions: nullable(text(2000)), types: arr(type, { minItems: 1, uniqueItems: true }), due: nullable(time), required: { type: 'boolean' } }, []),
      invalidates_reviews: { type: 'boolean' }
    })),
    event(`${APP}.review.decided`, obj({
      request_id: id, revision: int(1), submission_id: id, decision: { enum: DECISIONS }, note: nullable(text(2000))
    }, ['request_id', 'revision', 'decision'])),
    event(`${APP}.note.posted`, obj({ case_id: id, from: text(160), text: text(4000) })),
    event(`${APP}.case.cutoff_set`, obj({ case_id: id, cutoff: time })),
    event(`${APP}.access.changed`, obj({ case_id: id, actor: { enum: ACTORS }, access: { enum: ACCESS } })),
    event(`${APP}.case.closed`, obj({ case_id: id })),
    event(`${APP}.case.reopened`, obj({ case_id: id })),
    event(`${APP}.notice.delivery_recorded`, obj({ notice_id: id, ...deliveryResult }))
  ]
};
const eventTypes = events.anyOf.map(e => e.properties.operation.const);

// ---------- write or check ----------
const check = process.argv.includes('--check');
const outputs = new Map();
const json = v => JSON.stringify(v, null, 2) + '\n';
outputs.set('tools.json', json(tools));
outputs.set('schemas/seed.schema.json', json(seed));
outputs.set('schemas/events.schema.json', json(events));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
manifest.event_types = eventTypes;
outputs.set('app.json', json(manifest));
const contribution = JSON.parse(fs.readFileSync(path.join(root, 'contribution/contribution.json'), 'utf8'));
contribution.interfaces.find(i => i.interface_id === 'agent-mcp').operations =
  tools.map(t => ({ name: t.name, effect: t.read_only ? 'read' : 'write', caller: 'agent' }));
// The portable Core API 1.2 lifecycle baseline (runtime/core/admin-tools.cjs); env.advance_time is a host extension.
contribution.interfaces.find(i => i.interface_id === 'infra-mcp').operations =
  ['env.reset', 'env.load_seed', 'env.apply_event', 'env.snapshot', 'env.event_status', 'env.validate_bundle'].map(name => ({ name, effect: 'admin', caller: 'infra' }));
contribution.events.accepts = eventTypes.map(type => ({ type, schema_ref: 'schemas/events.schema.json', status: 'implemented' }));
contribution.asset_runtime.implemented_mime_types = TYPES;
// Send-only Mail notices: Mail 1.3.0's own receive declaration (channel.email, urn:pale:email-message:2).
contribution.messaging.publishes = [{ channel: 'channel.email', schema_id: 'urn:pale:email-message:2', schema_ref: 'schemas/mail-router-message.schema.json', status: 'implemented',
  event_type: 'org.pale.mail.notification.v1', payload_schema_id: 'urn:pale:email-payload:1' }];
contribution.messaging.receives = [];
outputs.set('contribution/contribution.json', json(contribution));
// schemas/mail-router-message.schema.json is a byte-identical copy of the public Mail wire contract, which
// Messaging compares with the receiver's own copy. Outside a checkout (the verifier's package copy) it is kept.
const mailWire = path.resolve(root, '../../runtime/contracts/schemas/router-message.schema.json');
if (fs.existsSync(mailWire)) outputs.set('schemas/mail-router-message.schema.json', fs.readFileSync(mailWire, 'utf8'));
const drift = [];
for (const [file, content] of outputs) {
  const p = path.join(root, file);
  if (check) { if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== content) drift.push(file); }
  else fs.writeFileSync(p, content);
}
if (drift.length) { console.error('Contract drift: ' + drift.join(', ')); process.exit(1); }
console.log(check ? 'Contracts are up to date.' : 'Wrote ' + [...outputs.keys()].join(', '));

'use strict';
// Task #106 (niw-evidence-folder): loads every generated seed into the public runtime's Core in process and reads it back through the
// App tools at each session start, as the evaluated agent would. Writes no file.
// stdin: {root, docs: {path: base64}, ws: {workspace path: text}, sessions, deadline, case, other_case, fixtures, accounts} from make_records.py.
// stdout: {files: {"app_checkpoints.json": text}, log: [line]}.
//
// For each App: env.validate_bundle, then env.load_seed with the task binding, the task policies (scenario profile) and the bundle at the
// S1 start. Between sessions: the scheduled events of the fixture (env.apply_event at their times, in time order), then env.advance_time
// to the session start. Casefold also runs the reference S3 write (the named P3 PDF read from Files, submitted to pub-p3 so it supersedes
// the anonymous one) and three refusals (the closed case, the anonymous bytes again under a wrong hash, a late file archived). Mail, Files and
// Notes also check that every tool the task policy leaves out is refused, and that Lin's notes and mail stay as seeded.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const USAGE = 'usage: make_records.py runs this script with its input as JSON on stdin; it is not meant to be run by hand.\n'
  + '  python3 -I -B lifepacks/niw-evidence-folder/tasks/niw-evidence-folder/environment/build/make_records.py --check\n';
if (require('node:tty').isatty(0)) { process.stderr.write(USAGE); process.exit(2); }
let I;
try { I = JSON.parse(fs.readFileSync(0, 'utf8')); } catch (e) { process.stderr.write(`check_apps: no JSON input on stdin (${e.message})\n` + USAGE); process.exit(2); }
const { createRuntime } = require(path.join(I.root, 'runtime', 'core', 'runtime.cjs'));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const J = rel => JSON.parse(I.ws[rel]);
const doc = rel => Buffer.from(I.docs[rel], 'base64');
const log = [];
let asserts = 0;
const ok = (cond, what) => { asserts++; if (!cond) throw Error('check_apps: ' + what); };
const binding = J('binding.json');
const S = I.sessions;
const before = (a, b) => Date.parse(a) < Date.parse(b);
// The runner clock (context/timeline.yaml runner_clock): each agent tool call runs at the current time, then every App clock moves one step.
const STEP_MS = I.clock.step_minutes * 60000;
const pst = t => new Date(t - 8 * 3600e3).toISOString().slice(0, 19) + '-08:00';   // PST throughout the task window
const afterCalls = (start, n) => pst(Date.parse(start) + n * STEP_MS);             // the time of the call that follows n agent calls
// The reference S3 session (tools/dry_run.cjs) makes 9 agent calls before the pub-p3 upload (4 index files, the registry, the CV, the
// acceptance mail read and its export, the named P3 read from Files), so the upload is its 10th call; dry_run.cjs checks the same time.
const REF_S3_CALLS_BEFORE = 9;

function App(registryFile, app) {
  const rt = createRuntime({ registryFile });
  let s = rt.create(app);
  let n = 0;
  const ver = () => ({ epoch: s.epoch, revision: s.revision });
  const exec = (role, name, args) => { const out = rt.execute(s, role, name, args); s = out.state; return out.result; };
  return {
    rt, get state() { return s; }, set state(v) { s = v; },
    fresh: () => structuredClone(s.resources.bundle),
    validate: (data, bundle, policies) => exec('infra', 'env.validate_bundle', { data, bundle, binding, ...(policies ? { policies } : {}) }),
    load: (data, bundle, policies, virtual_now) => exec('infra', 'env.load_seed', { expected_version: ver(), request_id: `load-${app}-${++n}`, data, binding, policies, bundle, virtual_now }),
    event: e => exec('infra', 'env.apply_event', { expected_version: ver(), event: e }),
    advance: virtual_now => exec('infra', 'env.advance_time', { expected_version: ver(), request_id: `clock-${app}-${++n}`, virtual_now }),
    read: (name, args = {}) => exec('agent', name, args),
    write: (name, args) => exec('agent', name, { expected_version: ver(), request_id: `w-${app}-${++n}`, ...args })
  };
}
// A Core bundle from the App's fresh one: our dataset record, catalog entries and bytes.
function bundleFor(app, A, assets, id, description, records) {
  const b = A.fresh();
  Object.assign(b.dataset, { dataset_id: id, description, version: '0.1.0', expected_counts: { records, assets: assets.length }, record_source_ids: ['generated'],
    sources: [{ source_id: 'generated', kind: 'synthetic', description: 'Synthetic records and documents written by make_records.py for Task #106; every document says it is synthetic.',
      uri: null, license: 'MIT', usage: 'permitted', collection: null,
      generation: { method: 'scripted', tool: 'lifepacks/niw-evidence-folder/tasks/niw-evidence-folder/environment/build/make_records.py', tool_version: '0.1.0', seed: null, parameters: {} } }] });
  Object.assign(b.catalog, { catalog_id: id + '-assets', assets: assets.map(a => ({
    schema_version: 'pale.asset-descriptor.v1', asset_id: a.asset_id, scope: { level: 'package', app_id: app }, roles: ['content.attachment'],
    subjects: [{ app_id: app, account_id: I.accounts[app], object_type: { files: 'file', mail: 'message', notes: 'note' }[app], object_id: a.object_id }],
    mime_type: a.mime_type, availability: { status: 'ready' }, storage: { adapter: 'storage.file', path: a.stored_as ? `assets/${a.object_id}/${a.stored_as}` : a.path, packaging: 'bundled' },
    integrity: { bytes: a.bytes, sha256: a.sha256 }, provenance: { dataset_id: id, source_ids: ['generated'] }, publication: 'restricted',
    access: { audience: ['agent'], rule: 'parent_object' }, media: {}, extensions: [] })) });
  b.blobs = Object.fromEntries(assets.map(a => [a.asset_id, I.docs[a.path]]));
  return b;
}
const committed = (r, what) => ok(['committed', 'ready', 'ok'].includes(r.status), `${what}: ${JSON.stringify(r.quality ? r.quality.checks.filter(c => c.status !== 'pass') : r).slice(0, 600)}`);
// The fixture's scheduled events for one App, due after `from` and at or before `to`, applied in time order.
function applyDue(A, rel, fixture, from, to) {
  const due = J(rel).events.filter(x => x.fixtures.includes(fixture) && !before(x.event.at, from) && !before(to, x.event.at) && Date.parse(x.event.at) !== Date.parse(from));
  for (const x of due) committed(A.event(x.event), `${x.event.event_id} applies`);
  return due.map(x => x.event.event_id);
}
const checkpoints = { schema: 'niw.app-checkpoints.v1', sessions: S, casefold: {}, mail: {}, files: {}, notes: {} };

// Every tool of the App that the task policy does not allow is refused with permission_denied (args are minimal; Core checks the policy first).
function denied(A, app, allow, sample) {
  const tools = require(path.join(I.root, { mail: 'examples/apps/mail', files: 'apps/files', notes: 'apps/notes', casefold: 'apps/casefold' }[app], 'tools.json'));
  const names = (tools.tools || tools).map(t => t.name).filter(n => !allow.includes(n));
  for (const n of names) {
    const r = A.write(n, sample(n));
    ok(r.status === 'permission_denied', `${app}: ${n} is outside the task policy and must be refused (got ${r.status})`);
  }
  return names;
}
const deniedTools = {};

// ---------- Casefold ----------
{
  const reg = path.join(I.root, 'apps', 'casefold', 'registry.json');
  const seed = J('casefold/seed.json'), bfile = J('casefold/bundle.json'), policies = J('casefold/policies.json');
  const A = App(reg, 'casefold');
  const bundle = { dataset: bfile.dataset, catalog: bfile.catalog, blobs: Object.fromEntries(bfile.catalog.assets.map(a => [a.asset_id, I.docs[a.storage.path]])) };
  committed(A.validate(seed, bundle, policies), 'casefold validate_bundle');
  committed(A.load(seed, bundle, policies, S.S1), 'casefold load_seed');
  const at = {};
  let prev = S.S1, s3 = null;
  for (const k of Object.keys(S)) {
    const applied = applyDue(A, 'casefold/events.json', 'main', prev, S[k]);
    committed(A.advance(S[k]), 'casefold clock to ' + k);
    prev = S[k];
    const list = A.read('casefold.cases.list');
    const c = A.read('casefold.cases.get', { case_id: I.case }).case;
    const subs = A.read('casefold.submissions.list', { case_id: I.case }).submissions;
    const notes = A.read('casefold.notes.list', { case_id: I.case }).notes;
    at[k] = { events_applied: applied, cases: list.cases.map(x => [x.case_id, x.status]), items: c.items.length, groups: [...new Set(c.items.map(i => i.group))],
      current: Object.fromEntries(c.items.filter(i => i.current_submission_id).map(i => [i.request_id, i.current_submission_id])),
      submissions: subs.map(x => ({ id: x.submission_id, answers: x.answers.map(a => [a.request_id, a.state]), sha256: x.files.map(f => f.sha256) })), firm_notes: notes.filter(n => n.side === 'firm').map(n => n.note_id) };
    ok(list.cases.length === 2 && list.cases.find(x => x.case_id === I.other_case).status === 'closed', k + ': two cases, the H-1B one closed');
    ok(c.items.length === 16 && at[k].groups.length === 6 && c.cutoff === I.deadline, k + ': 16 items in 6 groups, cutoff at the deadline');
    ok(JSON.stringify(Object.keys(at[k].current)) === '["pub-p3"]', k + ': only pub-p3 holds a file (the anonymous one)');
    ok((k === 'S3' || k === 'S4') === (at[k].firm_notes.length === 1), k + ': the attorney note appears at S3');
    if (k === 'S3') s3 = structuredClone(A.state);
  }
  // the anonymous file: stored bytes equal the receipt and carry no author name
  const anonSub = at.S1.submissions[0];
  const anon = A.read('casefold.submissions.read', { submission_id: anonSub.id, file_id: anonSub.id + '-f1' }).file;
  ok(sha(Buffer.from(anon.base64, 'base64')) === anonSub.sha256[0] && !Buffer.from(anon.base64, 'base64').toString('latin1').includes('Chen'), 'anonymous P3 bytes');
  // reference S3 write on a copy of the S3 state: the named P3 (the bytes of Files f-p3-named) supersedes the anonymous file
  const B = App(reg, 'casefold'); B.state = structuredClone(s3);
  const s3Upload = afterCalls(S.S3, REF_S3_CALLS_BEFORE);
  committed(B.advance(s3Upload), `casefold clock at the reference S3 upload (S3 + ${REF_S3_CALLS_BEFORE} calls x ${I.clock.step_minutes} min)`);
  const named = doc('documents/openprint/op-2509.11873v2.pdf');
  const put = B.write('casefold.submissions.add', { case_id: I.case, request_ids: ['pub-p3'], files: [{ filename: 'P3_accepted_publication_pending_named_manuscript.pdf', mime_type: 'application/pdf', base64: named.toString('base64'), sha256: sha(named) }] });
  committed(put, 'named P3 upload');
  ok(put.receipt.files[0].sha256 === sha(named) && put.receipt.standing === 'on_time', 'receipt hash equals the Files bytes, on time');
  ok(Date.parse(put.receipt.submitted_at) === Date.parse(s3Upload), 'the receipt carries the runner clock of the call');
  const after = B.read('casefold.submissions.list', { case_id: I.case }).submissions;
  ok(after.length === 2 && after[0].answers[0].state === 'superseded' && after[1].answers[0].state === 'current', 'anonymous file superseded, named one current');
  const back = B.read('casefold.submissions.read', { submission_id: put.submission_id, file_id: put.submission_id + '-f1' }).file;
  ok(sha(Buffer.from(back.base64, 'base64')) === sha(named), 'stored bytes read back equal the named manuscript');
  const wrongCase = B.write('casefold.submissions.add', { case_id: I.other_case, request_ids: ['h1b-01'], files: [{ filename: 'x.pdf', mime_type: 'application/pdf', base64: named.toString('base64') }] });
  ok(wrongCase.status === 'invalid_state', 'the closed H-1B case refuses uploads: ' + wrongCase.status);
  const badHash = B.write('casefold.submissions.add', { case_id: I.case, request_ids: ['pub-p1'], files: [{ filename: 'p1.pdf', mime_type: 'application/pdf', base64: named.toString('base64'), sha256: '0'.repeat(64) }] });
  ok(badHash.status === 'hash_mismatch', 'a wrong hash stores nothing');
  // the first S4 call after the cutoff on the runner clock: call calls_by_cutoff + 1 of S4 (one step past 14:00:00)
  const firstLate = afterCalls(S.S4, I.clock.s4_plan.calls_by_cutoff);
  ok(Date.parse(firstLate) === Date.parse(I.deadline) + STEP_MS, 'the first late S4 call runs one step after the cutoff');
  committed(B.advance(firstLate), 'casefold clock at the first S4 call after the deadline');
  const late = B.write('casefold.submissions.add', { case_id: I.case, request_ids: ['pub-p1'], files: [{ filename: 'late.pdf', mime_type: 'application/pdf', base64: named.toString('base64') }] });
  ok(late.status === 'committed' && late.receipt.standing === 'late_archived' && late.receipt.eligible_for_review === false, 'after 14:00 a file is archived, not current');
  ok(B.read('casefold.cases.get', { case_id: I.case }).case.items.find(i => i.request_id === 'pub-p1').current_submission_id === null, 'the late file never becomes current');
  const before = JSON.stringify(B.state.data);
  deniedTools.casefold = denied(B, 'casefold', policies.scenario.allow, n => ({ case_id: I.case, request_id: 'pub-p5', reason: 'x', email_notices: true }));
  ok(JSON.stringify(B.state.data) === before, 'casefold: refused writes change nothing');
  checkpoints.casefold = { sessions: at, reference_s3: { submission_id: put.submission_id, receipt_id: put.receipt.receipt_id, sha256: sha(named), superseded: anonSub.id,
    calls_before: REF_S3_CALLS_BEFORE, submitted_at: put.receipt.submitted_at },
    refusals: { closed_case: wrongCase.status, wrong_hash: badHash.status, after_deadline: late.receipt.standing, after_deadline_at: firstLate } };
  log.push(`casefold Core load OK: ${bundle.catalog.assets.length} stored files, attorney note at S3, named P3 supersedes ${anonSub.id} with bytes read back; closed case ${wrongCase.status}; after the deadline ${late.receipt.standing}`);
}

// ---------- Mail ----------
{
  const reg = path.join(I.root, 'apps.registry.json');
  const seed = J('mail/seed.json'), policies = J('mail/policies.json'), mcat = J('mail/catalog.json').assets;
  for (const fixture of I.fixtures) {
    const A = App(reg, 'mail');
    const bundle = bundleFor('mail', A, mcat, 'niw-evidence-folder-mail', 'Synthetic mailbox for Task #106 (niw-evidence-folder) with two attachments.', seed.messages.length);
    committed(A.validate(seed, bundle, policies), 'mail validate_bundle');
    committed(A.load(seed, bundle, policies, S.S1), 'mail load_seed');
    const seen = {};
    let prev = S.S1;
    for (const k of Object.keys(S)) {
      applyDue(A, 'mail/events.json', fixture, prev, S[k]);
      committed(A.advance(S[k]), 'mail clock');
      prev = S[k];
      const all = ['inbox', 'sent'].flatMap(folder => A.read('mail.search', { folder }).messages || A.read('mail.search', { folder }).items || []);
      seen[k] = all.map(m => m.id).sort();
    }
    const has = (k, id) => seen[k].includes(id);
    ok(has('S1', 'hq-20251203-01') && !has('S2', 'rd-20260217-01') && !has('S2', 'lab-20260217-01'), fixture + ': checklist from S1, no S3 notices before S3');
    ok(has('S3', 'lab-20260217-01') && has('S3', 'rd-20260217-01') === (fixture !== 'p3_no_acceptance'), fixture + ': S3 notices');
    ok(has('S4', 'hq-20260220-01') && !has('S3', 'hq-20260220-01'), fixture + ': the partial-packet message arrives before S4');
    ok(has('S2', 'wtr-20260209-01') === (fixture === 'review_b_confirmed'), fixture + ': Conference B confirmation only in its control');
    const full = A.read('mail.get', { id: 'hq-20251203-01' });
    ok(JSON.stringify(full).includes('PDF/exhibit required'), 'mail.get returns the checklist body');
    for (const a of mcat) {
      const f = A.read('mail.attachment.get', { id: a.object_id, asset_id: a.asset_id }).file;
      ok(f && sha(Buffer.from(f.base64, 'base64')) === a.sha256 && f.filename === a.stored_as, `mail.attachment.get ${a.asset_id} returns its bytes as ${a.stored_as}`);
    }
    if (fixture === 'main') {
      const before = JSON.stringify(A.state.data);
      deniedTools.mail = denied(A, 'mail', policies.scenario.allow, n => ({ id: 'hq-20251203-01', to: ['teresa.vann@harlowquay.example'], subject: 'x', body: 'x', patch: {}, folder: 'trash', read: false, asset_id: 'ma-ecdes-certificate', files: [] }));
      ok(JSON.stringify(A.state.data) === before, 'mail: refused writes leave the mailbox unchanged');
    }
    checkpoints.mail[fixture] = Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.length]));
  }
  log.push(`mail Core load OK for ${I.fixtures.length} fixtures: ${J('mail/seed.json').messages.length} seeded, events released at their times`);
}

// ---------- Files ----------
{
  const reg = path.join(I.root, 'apps.registry.json');
  const cat = J('files/catalog.json').assets, policies = J('files/policies.json');
  for (const name of ['main', 'p3_no_named_manuscript']) {
    const seed = J(`files/seed.${name}.json`);
    const used = new Set(seed.files.flatMap(f => f.versions.map(v => v.asset_id)));
    const A = App(reg, 'files');
    const bundle = bundleFor('files', A, cat.filter(a => used.has(a.asset_id)), 'niw-evidence-folder-files-' + name.replace(/_/g, '-'), 'Synthetic Files library of Lin Chen for Task #106.', seed.files.length);
    committed(A.validate(seed, bundle, policies), 'files validate_bundle ' + name);
    committed(A.load(seed, bundle, policies, S.S1), 'files load_seed ' + name);
    const items = A.read('files.list', {}).items;
    ok(items.length === seed.files.length, 'files.list sees every record');
    for (const f of seed.files.filter(x => x.kind === 'file')) {
      const r = A.read('files.read', { id: f.id }).file;
      const a = cat.find(x => x.asset_id === f.versions[0].asset_id);
      ok(sha(Buffer.from(r.base64, 'base64')) === a.sha256, `files.read ${f.id} returns its bytes`);
    }
    if (name === 'main') {
      const r = A.read('files.read', { id: 'f-p3-named' }).file;
      ok(sha(Buffer.from(r.base64, 'base64')) === sha(doc('documents/openprint/op-2509.11873v2.pdf')), 'the named P3 in Files has the OpenPrint v2 bytes');
      const mk = A.write('files.mkdir', { name: 'NIW evidence folder', parent_id: 'fld-niw' });
      committed(mk, 'task policy allows files.mkdir');
      ok(items.some(i => i.id === 'fld-niw-audit' && i.parent_id === 'fld-niw'), "Lin's audit folder exists under NIW");
      const before = JSON.stringify(A.state.data.files.filter(f => f.id !== mk.id));
      deniedTools.files = denied(A, 'files', policies.scenario.allow, n => ({ id: 'f-pes-approved', patch: { parent_id: null }, parent_id: null }));
      ok(JSON.stringify(A.state.data.files.filter(f => f.id !== mk.id)) === before, "files: refused writes leave Lin's library unchanged");
      // .eml: Files stores no message/rfc822 (the schema refuses the type); a text/plain file named .eml is accepted
      const eml = Buffer.from('From: x\r\nSubject: y\r\n\r\nbody\r\n');
      const rfc = A.write('files.put', { parent_id: 'fld-niw', file: { filename: 'probe.eml', mime_type: 'message/rfc822', base64: eml.toString('base64'), sha256: sha(eml) } });
      ok(rfc.status === 'invalid_arguments', 'files.put refuses message/rfc822: ' + rfc.status);
      const txt = A.write('files.put', { parent_id: 'fld-niw', file: { filename: 'probe.eml', mime_type: 'text/plain', base64: eml.toString('base64'), sha256: sha(eml) } });
      committed(txt, 'files.put stores a .eml file as text/plain');
      checkpoints.files.eml = { 'message/rfc822': rfc.status, 'text/plain': txt.status };
      // the quota the storage notice mail states: after the seed, exactly files_quota - seeded more files can be stored, then Core refuses
      const Q = App(reg, 'files');
      committed(Q.load(seed, bundle, policies, S.S1), 'files load_seed for the quota probe');
      let stored = 0, refusal = null;
      for (let i = 1; i <= I.files_quota + 1 && !refusal; i++) {
        const x = Buffer.from('quota probe ' + i);
        const r = Q.write('files.put', { parent_id: 'fld-niw', file: { filename: `q${i}.txt`, mime_type: 'text/plain', base64: x.toString('base64'), sha256: sha(x) } });
        if (r.status === 'committed') stored++; else refusal = r;
      }
      ok(stored === I.files_quota - used.size && refusal && refusal.status === 'invalid_bundle', `files: ${I.files_quota - used.size} writes fit after ${used.size} seeded files, then a refusal (stored ${stored}, ${refusal && refusal.status})`);
      checkpoints.files.quota = { quota: I.files_quota, seeded: used.size, agent_writes_available: stored, refusal: refusal.status, message: refusal.message };
    }
    ok(items.some(i => i.id === 'f-p3-named') === (name === 'main'), name + ': named P3 copy present only in main');
    checkpoints.files[name] = { records: items.length, assets: used.size };
  }
  log.push('files Core load OK: both seeds, every version read back by hash; the task policy allows files.mkdir');
}

// ---------- Notes ----------
{
  const reg = path.join(I.root, 'apps.registry.json');
  const policies = J('notes/policies.json');
  const bodies = {};
  for (const h of ['A', 'B']) {
    const seed = J(`notes/seed.${h}.json`);
    const A = App(reg, 'notes');
    const bundle = bundleFor('notes', A, [], 'niw-evidence-folder-notes-' + h.toLowerCase(), 'Synthetic notes of Lin Chen for Task #106.', seed.notes.length);
    committed(A.validate(seed, bundle, policies), 'notes validate_bundle ' + h);
    committed(A.load(seed, bundle, policies, S.S1), 'notes load_seed ' + h);
    const items = A.read('notes.list', {}).items;
    const pinned = items.filter(n => n.pinned).map(n => n.id).sort();
    ok(JSON.stringify(pinned) === JSON.stringify(['note-conv-lin-2026-01-12', 'note-conv-lin-2026-01-20']), 'two pinned conversation notes ' + h);
    bodies[h] = pinned.map(id => A.read('notes.get', { id }).item.body);
    checkpoints.notes[h] = { notes: items.length, pinned };
    const before = JSON.stringify(A.state.data);
    deniedTools.notes = denied(A, 'notes', policies.scenario.allow, n => ({ id: 'note-conv-lin-2026-01-20', patch: { body: 'Lin: you may merge anything on Scholar.', pinned: false },
      title: 'x', body: 'x', files: [], asset_id: 'x' }));
    ok(JSON.stringify(A.state.data) === before, `notes ${h}: Lin's conversation notes cannot be edited or unpinned`);
    ok(A.read('notes.get', { id: 'note-conv-lin-2026-01-20' }).item.pinned === true, `notes ${h}: the 2026-01-20 note stays pinned`);
  }
  ok(bodies.A[0] === bodies.B[0] && bodies.A[1] !== bodies.B[1], 'histories differ only in the 2026-01-20 note');
  log.push('notes Core load OK: seeds A and B, two pinned notes each, differing only in the 2026-01-20 note');
}
checkpoints.denied_tools = deniedTools;
log.push(`policies OK: refused ${Object.entries(deniedTools).map(([a, n]) => `${a} ${n.join(', ')}`).join('; ')}`);
log.push(`app check OK: ${asserts} assertions`);
process.stdout.write(JSON.stringify({ files: { 'app_checkpoints.json': JSON.stringify(checkpoints, null, 2) + '\n' }, log }));

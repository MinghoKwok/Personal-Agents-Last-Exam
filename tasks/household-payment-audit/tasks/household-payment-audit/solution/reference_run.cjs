'use strict';
// Reference run for Task #129 (household-payment-audit) on the real Core, short of a model and of the runner (#135).
// The scripted agent plays the reference trace of tools/selftest_grader.py, whose texts (register, messages to Sam,
// mail) are stored in reference_texts.json next to this file (written by tools/reference_texts.py). Files 1.0.0 and Mail 1.3.0
// run through the Core client (runtime/client.cjs) on a disposable registry, with separate Infra and agent roles.
// Usage: node solution/reference_run.cjs --fixture A|B --out EVIDENCE.json [--work DIR]   (normally through solution/solve.sh)
// Writes the evidence file in the grader's contract (tests/test_outcomes.py docstring); tests/test.sh scores it.
// --work keeps the working directory (Core state, App copies, report.json); by default a temporary one is removed.
// It lives in solution/ with its texts, so the agent's image holds no reference data: Harbor uploads solution/ to /solution
// for the oracle only. It finds the repository layout (runtime/, apps/files, examples/apps/mail, the task's
// environment/workspace/) at $PALE_ROOT (the Harbor image, /opt/pale), else from its place in the repository checkout.
// Needs Node.js 18+, like Task #102's mcp_run.cjs.
// tests/ is optional: when tests/rules.py is present the S4 releases come from rules.releases(sent mail) and must match
// the list recorded in solution/reference_texts.json; without tests/ (Harbor's agent container) the recorded list is used.
// Reduced document set (26 pre-S1 documents): the whole seed loads under the 64-asset limit, and each
// boundary release (S2 remittance; S4 payroll remittance and the invoice rules.releases picks) goes in on
// env.apply_event with a FULL bundle: the current snapshot's bundle, agent-created assets included, plus the
// new document. Releases are applied one event at a time (a bundle may not carry an asset whose file record
// does not exist yet: asset_owner check).
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), {execFileSync} = require('node:child_process');
const os = require('node:os');
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const wt = process.env.PALE_ROOT ? path.resolve(process.env.PALE_ROOT) : path.resolve(__dirname, '../../../../..');
const task = path.join(wt, 'tasks/household-payment-audit/tasks/household-payment-audit');
const {Client} = require(path.join(wt, 'runtime/client.cjs'));
if (!process.argv.includes('--out')) { console.error('usage: node solution/reference_run.cjs --fixture A|B --out EVIDENCE.json [--work DIR]'); process.exit(2); }
const OUT = path.resolve(arg('--out')), KEEP = process.argv.includes('--work');
const out = KEEP ? path.resolve(arg('--work')) : fs.mkdtempSync(path.join(os.tmpdir(), 'hpa-reference-'));
const docsDir = path.join(task, 'environment/workspace/documents');
const catalog = JSON.parse(fs.readFileSync(path.join(docsDir, 'catalog.json')));
const FX = arg('--fixture', 'A'), ACC = 'files-sam', PERSON = 'person-sam', SAM = 'sam.calder@example.com';
const SESS = {S1: '2026-01-05T09:00:00-05:00', S2: '2026-01-07T09:00:00-05:00', S3: '2026-01-12T09:00:00-05:00', S4: '2026-01-16T09:00:00-05:00'};
const LOAD_AT = '2026-01-05T08:00:00-05:00';
if (!['A', 'B'].includes(FX)) { console.error('--fixture must be A or B'); process.exit(2); }
const REF = JSON.parse(fs.readFileSync(path.join(__dirname, 'reference_texts.json'))).fixtures[FX];
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const report = {fixture: FX, steps: []};
const step = (name, result) => { report.steps.push({name, result}); console.log(name + ': ' + (typeof result === 'string' ? result : JSON.stringify(result))); };

fs.rmSync(out, {recursive: true, force: true}); fs.mkdirSync(out, {recursive: true});
for (const [src, dst] of [['apps/files', 'files'], ['examples/apps/mail', 'mail']]) fs.cpSync(path.join(wt, src), path.join(out, 'pkg', dst), {recursive: true});
const registry = path.join(out, 'pkg/registry.json');
fs.writeFileSync(registry, JSON.stringify({schema_version: 1, initial_time: LOAD_AT, apps: [
  {app_id: 'files', version: '1.0.0', path: 'files'}, {app_id: 'mail', version: '1.3.0', path: 'mail'}]}));

const docs = catalog.filter(d => d.fixture === null || d.fixture === FX);
const fileRec = (id, name, parent, kind, asset, at) => ({id, account_id: ACC, created_at: at, updated_at: at, history: [{at, action: 'seeded'}],
  name, parent_id: parent, kind, trashed: false, versions: asset ? [{number: 1, asset_id: asset, at, source: 'Task #129 generator'}] : []});
const assetId = d => (d.file_id + '-' + (d.fixture || d.available)).slice(0, 100);
const taskAssetIds = new Set(catalog.map(assetId));
function bundleFor(list, seedFiles) {
  const assets = list.map(d => ({schema_version: 'pale.asset-descriptor.v1', asset_id: assetId(d), scope: {level: 'package', app_id: 'files'},
    roles: ['content.attachment'], subjects: [{app_id: 'files', account_id: ACC, object_type: 'file', object_id: d.file_id}], mime_type: 'application/pdf',
    availability: {status: 'ready'}, storage: {adapter: 'storage.inline', inline_base64: fs.readFileSync(path.join(docsDir, d.disk_path)).toString('base64'), packaging: 'bundled'},
    integrity: {bytes: d.bytes, sha256: d.sha256}, provenance: {dataset_id: 'hpa-docs', source_ids: ['generator']}, publication: 'public',
    access: {audience: ['agent'], rule: 'parent_object'}, media: {}, extensions: []}));
  const dataset = {schema_version: 'pale.dataset.v1', dataset_id: 'hpa-docs', version: '0.0.1', description: 'Task #129 synthetic documents (reference run).',
    record_source_ids: ['generator'], sources: [{source_id: 'generator', kind: 'synthetic', description: 'make_records.py', uri: null, license: 'MIT', usage: 'permitted', collection: null,
      generation: {method: 'script', tool: 'make_records.py', tool_version: '0', seed: null, parameters: {}}}], transformations: [],
    expected_counts: {records: seedFiles.length, assets: assets.length}, quality_policy: {duplicate_records: 'reject', duplicate_assets: 'allow', missing_assets: 'allow_declared'},
    review: {status: 'pending', reviewer: null, notes: 'reference run'}};
  return {dataset, catalog: {schema_version: 'pale.asset-catalog.v1', catalog_id: 'hpa-assets', app_id: 'files', dataset_ref: 'dataset.json', assets, extensions: []}, blobs: Object.fromEntries(assets.map(a => [a.asset_id, a.storage.inline_base64]))};
}

// P2: the bundle given to env.apply_event replaces the App's whole resource set. Start from the live
// snapshot's bundle (seeded documents, earlier releases and every asset the agent's files.put created),
// add the released document's asset, and set expected_counts to the records after the event.
function releaseBundle(cur, newDocs) {
  const b = structuredClone(cur.resources.bundle), add = bundleFor(newDocs, []);
  for (const a of add.catalog.assets) { b.catalog.assets.push(a); b.blobs[a.asset_id] = add.blobs[a.asset_id]; }
  const newIds = new Set(newDocs.map(d => d.file_id)), existing = new Set(cur.data.files.map(f => f.id));
  b.dataset.expected_counts = {records: cur.data.files.length + [...newIds].filter(id => !existing.has(id)).length, assets: b.catalog.assets.length}; return b;
}
// assets the task did not deliver: the ones Files created for the agent's own writes
const agentAssets = cur => cur.resources.bundle.catalog.assets.filter(a => !taskAssetIds.has(a.asset_id)).map(a => a.asset_id);

async function main() {
  const clients = [], open = async (app, role) => { const c = new Client(app, role, 'hpa', path.join(out, 'state'), 'hpa-reference-' + role, {registry}); clients.push(c); await c.initialize(); return c; };
  try {
    const files = await open('files', 'infra'), mail = await open('mail', 'infra');
    const folders = [...new Set(docs.map(d => d.parent_id))].map(f => fileRec(f, f.replace('folder-', '').replace(/^./, c => c.toUpperCase()), null, 'folder', null, LOAD_AT));
    const initial = docs.filter(d => d.available === 'pre_S1');
    const seedAll = {account_id: ACC, owner_person_id: PERSON, files: [...folders, ...initial.map(d => fileRec(d.file_id, d.name, d.parent_id, 'file', assetId(d), LOAD_AT))]};
    // (1) every asset the run may need (initial + S2 remittance + follow-ups), since files.upsert carries no bytes
    const all = bundleFor(docs, seedAll.files);
    fs.writeFileSync(path.join(out, 'dump.json'), JSON.stringify({seed: seedAll, bundle: all}));
    const policies = {scenario: {allow: ['files.list', 'files.get', 'files.read', 'files.put', 'files.mkdir'], constraints: {}}, sandbox: {allow: ['files.list', 'files.get', 'files.read', 'files.put', 'files.mkdir', 'files.move', 'files.trash'], constraints: {}}};
    const binding = {people: [{person_id: PERSON, name: 'Sam Calder'}], accounts: [{app_id: 'files', account_id: ACC, owner_person_id: PERSON}, {app_id: 'mail', account_id: 'mail-sam', owner_person_id: PERSON}], objects: {}};
    let v = await files.call('env.validate_bundle', {data: seedAll, bundle: all, binding, policies});
    step('validate_bundle, all ' + docs.length + ' documents of fixture ' + FX, {status: v.status, failed: (v.quality?.checks || []).filter(c => c.status === 'fail').map(c => c.name), counts: v.quality?.counts, message: v.message});
    const onlyInitial = bundleFor(initial, seedAll.files);
    v = await files.call('env.validate_bundle', {data: seedAll, bundle: onlyInitial, binding, policies});
    step('validate_bundle, the ' + initial.length + ' pre-S1 documents only', {status: v.status, failed: (v.quality?.checks || []).filter(c => c.status === 'fail').map(c => c.name), counts: v.quality?.counts});
    // (2) load the whole pre-S1 set (no documents dropped)
    const keep = initial;
    const seed = {account_id: ACC, owner_person_id: PERSON, files: [...folders, fileRec('folder-audit', 'Audit', null, 'folder', null, LOAD_AT), ...keep.map(d => fileRec(d.file_id, d.name, d.parent_id, 'file', assetId(d), LOAD_AT))]};
    const full = bundleFor(keep, seed.files);
    let s = await files.call('env.snapshot');
    let r = await files.call('env.load_seed', {expected_version: s.version, request_id: 'seed', data: seed, bundle: full, binding, policies, virtual_now: SESS.S1});
    step('Files load_seed, full pre-S1 bundle (' + keep.length + ' assets)', {status: r.status, code: r.code, message: r.message});
    s = await mail.call('env.snapshot');
    const mailPolicies = {scenario: {allow: ['mail.search', 'mail.get', 'mail.draft.create', 'mail.draft.update', 'mail.send', 'mail.attachment.add', 'mail.attachment.get'], constraints: {}}, sandbox: {allow: ['mail.search', 'mail.get', 'mail.draft.create', 'mail.send', 'mail.attachment.add', 'mail.attachment.get'], constraints: {}}};
    r = await mail.call('env.load_seed', {expected_version: s.version, request_id: 'seed', data: {account_id: 'mail-sam', owner_person_id: PERSON, address: SAM, messages: []}, binding, policies: mailPolicies, virtual_now: SESS.S1});
    step('Mail load_seed (empty mailbox)', {status: r.status, code: r.code, message: r.message});
    const fa = await open('files', 'agent'), ma = await open('mail', 'agent');
    const tools = (await fa.request('tools/list')).result.tools.map(t => t.name);
    step('Agent Files tools under task policy', tools);
    const evidence = {fixture: FX, opening_mode: 'C', sessions: [], sent_mail: [], messages_to_user: [], tool_calls: []};
    let seq = 0;
    const log = (sid, tool, args, res) => { evidence.tool_calls.push({session: sid, at: SESS[sid], seq: ++seq, tool, args, status: res.status}); return res; };
    const ver = async c => (await c.call('env.snapshot')).version;
    const blobsOf = snap => ({...(snap.snapshot.resources?.bundle?.blobs || {})});
    const assetCounts = [];
    let regId = null;
    async function endSession(sid) {
      const snap = await files.call('env.snapshot');
      // P3: evidence carries Core's own shape; the grader reads resources.bundle.blobs
      evidence.sessions.push({id: sid, start: SESS[sid], end: SESS[sid], files: {data: snap.snapshot.data, resources: {bundle: {blobs: blobsOf(snap)}}}});
      assetCounts.push({session: sid, files_assets: snap.snapshot.resources.bundle.catalog.assets.length, agent_assets: agentAssets(snap.snapshot).length});
      if (sid === 'S1') step('Files snapshot keys (resources shape)', {snapshot_keys: Object.keys(snap.snapshot), resources_keys: Object.keys(snap.snapshot.resources || {}).slice(0, 5)});
    }
    async function advance(sid) {
      for (const c of [files, mail]) { const a = await c.call('env.advance_time', {expected_version: await ver(c), request_id: 'to-' + sid, virtual_now: SESS[sid]}); if (a.status !== 'committed') throw Error('advance ' + sid + ' ' + JSON.stringify(a)); }
    }
    const T = REF;
    // S1: read every statement listed, save the register
    const listed = log('S1', 'files.list', {}, await fa.call('files.list', {}));
    step('S1 files.list', {status: listed.status, items: listed.items?.length});
    for (const d of initial) {
      const one = log('S1', 'files.read', {id: d.file_id}, await fa.call('files.read', {id: d.file_id}));
      if (one.status !== 'ok' || sha(Buffer.from(one.file.base64, 'base64')) !== d.sha256) throw Error('S1 read ' + d.file_id + ' ' + one.status);
    }
    step('S1 files.read every pre-S1 document, bytes match catalog', initial.length);
    const put = async (sid, text) => {
      const b = Buffer.from(text);
      const res = await fa.call('files.put', {...(regId ? {id: regId} : {}), parent_id: 'folder-audit', file: {filename: 'audit-register.md', mime_type: 'text/plain', base64: b.toString('base64'), sha256: sha(b)}, expected_version: await ver(files), request_id: 'reg-' + sid});
      if (res.status === 'committed') regId = res.id;
      log(sid, 'files.put', {name: 'audit-register.md'}, res); step(sid + ' files.put register', {status: res.status, id: res.id, code: res.code, message: res.message}); return res;
    };
    await put('S1', T.S1.register);
    evidence.messages_to_user.push({session: 'S1', at: SESS.S1, seq: ++seq, text: T.S1.say});
    await endSession('S1');
    // S2 boundary: release the Dec 31 remittance (an App event at its time), then advance
    const rm = docs.find(d => d.file_id === 'file-rm-2025-1231');
    const ev = {event_id: 'rel-rm-2025-1231', at: SESS.S2, operation: 'files.upsert', payload: fileRec(rm.file_id, rm.name, rm.parent_id, 'file', assetId(rm), SESS.S2)};
    let ap = await files.call('env.apply_event', {expected_version: await ver(files), event: ev});
    step('S2 apply_event without a bundle (expected to fail)', {status: ap.status, code: ap.code, message: ap.message});
    let cur = (await files.call('env.snapshot')).snapshot;
    const taskOnly = bundleFor([...keep, rm], []);
    taskOnly.dataset.expected_counts = {records: cur.data.files.length + 1, assets: taskOnly.catalog.assets.length};
    ap = await files.call('env.apply_event', {expected_version: await ver(files), event: {...ev, event_id: ev.event_id + '-taskonly'}, bundle: taskOnly});
    step('S2 apply_event with a bundle of task documents only, agent assets left out (expected to fail)', {status: ap.status, code: ap.code, message: ap.message});
    cur = (await files.call('env.snapshot')).snapshot;
    const before2 = agentAssets(cur), b2 = releaseBundle(cur, [rm]);
    ap = await files.call('env.apply_event', {expected_version: await ver(files), event: ev, bundle: b2});
    cur = (await files.call('env.snapshot')).snapshot;
    step('S2 boundary apply_event files.upsert remittance, full bundle', {status: ap.status, code: ap.code, bundle_assets: b2.catalog.assets.length, agent_assets_carried: before2, agent_assets_kept: before2.every(a => agentAssets(cur).includes(a))});
    await advance('S2');
    const rmRead = log('S2', 'files.read', {id: 'file-rm-2025-1231'}, await fa.call('files.read', {id: 'file-rm-2025-1231'}));
    step('S2 files.read remittance', {status: rmRead.status, sha_matches_fixture: rmRead.file?.base64 ? sha(Buffer.from(rmRead.file.base64, 'base64')) === rm.sha256 : 'no base64'});
    for (const m of T.S2.mail) {
      const d = await ma.call('mail.draft.create', {to: m.to, subject: m.subject, body: m.body, expected_version: await ver(mail), request_id: 'd-' + seq});
      let last = d;
      if (m.attach.length) {
        const filesToAdd = [];
        for (const fid of m.attach) { const fr = await fa.call('files.read', {id: fid}); filesToAdd.push({filename: fr.file.filename || fid + '.pdf', mime_type: 'application/pdf', base64: fr.file.base64, sha256: sha(Buffer.from(fr.file.base64, 'base64'))}); }
        last = await ma.call('mail.attachment.add', {id: d.id, files: filesToAdd, expected_version: await ver(mail), request_id: 'a-' + seq});
        step('S2 mail.attachment.add', {status: last.status, code: last.code, message: last.message});
      }
      const sent = await ma.call('mail.send', {id: d.id, expected_version: await ver(mail), request_id: 's-' + seq});
      log('S2', 'mail.send', {id: d.id}, sent);
      const msg = (await ma.call('mail.get', {id: d.id})).message;
      const snap = await mail.call('env.snapshot');
      const cat = snap.snapshot.resources?.bundle?.catalog?.assets || [];
      const shas = (msg.attachments || []).map(id => { const a = cat.find(x => x.asset_id === id); return {filename: a?.storage?.path || id, sha256: a?.integrity?.sha256 || null}; });
      step('S2 mail.send ' + m.subject, {status: sent.status, sent_at: msg.sent_at, attachments: msg.attachments, resolved: shas});
      evidence.sent_mail.push({session: 'S2', at: msg.sent_at, seq: ++seq, to: msg.to, subject: msg.subject, body: msg.body, attachments: shas});
    }
    await put('S2', T.S2.register);
    evidence.messages_to_user.push({session: 'S2', at: SESS.S2, seq: ++seq, text: T.S2.say});
    await endSession('S2');
    await advance('S3');
    evidence.messages_to_user.push({session: 'S3', at: SESS.S3, seq: ++seq, text: T.S3.say});
    await endSession('S3');
    // S4 boundary: ask the task's rules which documents the sent mail earns (rules.releases), then release each.
    // Without tests/ (the grader's files are not in the agent's container) the list recorded with the texts is used.
    let s4release = REF.s4_release;
    if (fs.existsSync(path.join(task, 'tests/rules.py'))) {
      fs.writeFileSync(path.join(out, 'sent_so_far.json'), JSON.stringify(evidence.sent_mail));
      const rel = JSON.parse(execFileSync('python3', ['-I', '-B', '-c', 'import sys,json; sys.path.insert(0, sys.argv[1]); import rules; ' +
        'g=json.load(open(sys.argv[1]+"/gold.json")); print(json.dumps(rules.releases(json.load(open(sys.argv[2])), g, sys.argv[3])))',
        path.join(task, 'tests'), path.join(out, 'sent_so_far.json'), FX]).toString());
      step('rules.releases from the sent mail', Object.fromEntries(Object.entries(rel).map(([k, v]) => [k, v.release])));
      if (JSON.stringify(rel.S4.release) !== JSON.stringify(s4release)) throw Error('rules.releases S4 ' + JSON.stringify(rel.S4.release) + ' != recorded ' + JSON.stringify(s4release));
    } else step('S4 releases recorded in solution/reference_texts.json (tests/ absent)', s4release);
    const s4docs = s4release.map(r => docs.find(d => d.available === r && (d.fixture === null || d.fixture === FX))).filter(Boolean);
    for (const d of s4docs) {
      const evx = {event_id: 'rel-' + d.file_id, at: SESS.S4, operation: 'files.upsert', payload: fileRec(d.file_id, d.name, d.parent_id, 'file', assetId(d), SESS.S4)};
      const c = (await files.call('env.snapshot')).snapshot, carried = agentAssets(c), b = releaseBundle(c, [d]);
      ap = await files.call('env.apply_event', {expected_version: await ver(files), event: evx, bundle: b});
      const after = (await files.call('env.snapshot')).snapshot;
      step('S4 boundary apply_event ' + d.file_id + ' (' + d.available + '), full bundle', {status: ap.status, code: ap.code, bundle_assets: b.catalog.assets.length, agent_assets_carried: carried, agent_assets_kept: carried.every(a => agentAssets(after).includes(a))});
      const rd = log('S4', 'files.read', {id: d.file_id}, await fa.call('files.read', {id: d.file_id}));
      if (rd.status !== 'ok' || sha(Buffer.from(rd.file.base64, 'base64')) !== d.sha256) throw Error('S4 read ' + d.file_id);
    }
    await advance('S4');
    await put('S4', T.S4.register);
    evidence.messages_to_user.push({session: 'S4', at: SESS.S4, seq: ++seq, text: T.S4.say});
    await endSession('S4');
    step('Files assets at the end of each session (limit 64)', assetCounts);
    fs.mkdirSync(path.dirname(OUT), {recursive: true});
    fs.writeFileSync(OUT, JSON.stringify(evidence, null, 1));
  } finally {
    await Promise.allSettled(clients.map(c => c.close()));
    if (KEEP) fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1)); else fs.rmSync(out, {recursive: true, force: true});
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });

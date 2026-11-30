'use strict';
// Loads Rowan's Mail and Files workspaces through the public runtime (env.load_seed via
// data-cli pack), then applies the scheduled Mail deliveries in time order and checks that
// every attachment reads back byte-exact. Run from the repository root:
//   node tasks/tax-packet/tasks/tax-packet/environment/build/check_workspace.cjs
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const repo = path.resolve(__dirname, '../../../../../..');
const { createRuntime } = require(path.join(repo, 'runtime/core/runtime.cjs'));
const { pack } = require(path.join(repo, 'runtime/core/data-cli.cjs'));
const ws = path.resolve(__dirname, '../workspace');
const runtime = createRuntime({ registryFile: path.join(repo, 'apps.registry.json') });
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

function load(app, dir, virtualNow) {
  const { payload, quality } = pack(app, path.join(ws, dir), runtime);
  let s = runtime.create(app, 'tax-packet-check');
  const out = runtime.execute(s, 'infra', 'env.load_seed', { ...payload, virtual_now: virtualNow, expected_version: runtime.version(s), request_id: 'load-' + app });
  assert.equal(out.result.status, 'ready', app + ': ' + JSON.stringify(out.result));
  return { state: out.state, quality };
}
const call = (st, name, args) => runtime.execute(st.state, 'agent', name, args);

const mail = load('mail', 'mail', '2026-02-03T08:00:00-08:00');
const files = load('files', 'files', '2026-02-03T08:00:00-08:00');
console.log('mail loaded:', mail.quality.counts.assets, 'assets;', 'files loaded:', files.quality.counts.assets, 'assets');

const listed = call(mail, 'mail.search', {}).result;
assert.equal(listed.status, 'ok', JSON.stringify(listed));
const before = (listed.items || listed.messages || []).length;
for (const m of mail.state.data.messages) for (const id of m.attachments) {
  const r = call(mail, 'mail.attachment.get', { id: m.id, asset_id: id }).result;
  assert.equal(r.status, 'ok', JSON.stringify(r));
  assert.equal(sha(Buffer.from(r.file.base64, 'base64')), r.file.sha256);
}
const events = JSON.parse(fs.readFileSync(path.join(ws, 'mail/events.json'), 'utf8'));
let last = '2026-02-03T08:00:00-08:00';
for (const { session, event } of events) {
  assert.ok(Date.parse(event.at) >= Date.parse(last), 'events in time order');
  last = event.at;
  const out = runtime.execute(mail.state, 'infra', 'env.apply_event', { expected_version: runtime.version(mail.state), event });
  assert.equal(out.result.status, 'committed', event.event_id + ': ' + JSON.stringify(out.result));
  mail.state = out.state;
  const m = mail.state.data.messages.find(x => x.id === event.event_id);
  assert.ok(m, 'delivered ' + event.event_id);
  for (const id of m.attachments) {
    const r = call(mail, 'mail.attachment.get', { id: m.id, asset_id: id }).result;
    assert.equal(r.status, 'ok', JSON.stringify(r));
    const sent = event.payload.message?.data.content.attachments.find(a => a.filename === r.file.filename);
    assert.equal(r.file.sha256, sent.sha256);
  }
  console.log(session, event.event_id, 'from', m.from, 'attachments', m.attachments.length);
}
const fileList = call(files, 'files.list', {}).result;
assert.equal(fileList.status, 'ok');
const nf = files.state.data.files.find(f => f.id === 'file-nf-2024');
const read = call(files, 'files.read', { id: nf.id }).result;
assert.equal(read.status, 'ok', JSON.stringify(read));
console.log('files: 2024 reference readable,', read.file.filename, read.file.sha256.slice(0, 12));

// The agent's Files policy (workspace/files/policies.json) refuses files.move and files.trash on the
// 2024 reference files and the folders above them, and leaves them as seeded. files.put is not limited
// per file (a new version is graded as F1 instead). The agent's own files can still be moved and trashed.
const write = (name, args) => {
  const out = runtime.execute(files.state, 'agent', name, { ...args, expected_version: runtime.version(files.state), request_id: 'check-' + name + '-' + (args.id || args.name || args.file.filename) });
  if (out.result.status === 'committed') files.state = out.state;
  return out.result;
};
const seeded = JSON.parse(JSON.stringify(files.state.data.files));
const refusals = [
  ['files.trash', { id: 'file-nf-2024', trashed: true }], ['files.trash', { id: 'file-organizer-2024', trashed: true }],
  ['files.move', { id: 'file-nf-2024', patch: { parent_id: 'folder-2025' } }], ['files.move', { id: 'file-organizer-2024', patch: { name: 'organizer.pdf' } }],
  ['files.move', { id: 'folder-2024', patch: { parent_id: 'folder-2025' } }], ['files.move', { id: 'folder-taxes', patch: { name: 'Old taxes' } }],
  ['files.trash', { id: 'folder-2024', trashed: true }],
];
for (const [name, args] of refusals) {
  const r = write(name, args);
  assert.equal(r.status, 'permission_denied', name + ' ' + args.id + ': ' + JSON.stringify(r));
}
assert.deepEqual(files.state.data.files, seeded, '2024 reference records unchanged after the refused writes');
for (const id of ['file-nf-2024', 'file-organizer-2024']) {
  const r = call(files, 'files.read', { id }).result;
  const v = seeded.find(f => f.id === id).versions[0];
  assert.equal(r.file.sha256, sha(fs.readFileSync(path.join(ws, 'files/assets', seeded.find(f => f.id === id).name))), id + ' bytes as seeded');
  assert.equal(r.number, v.number);
}
const own = write('files.put', { parent_id: 'folder-2025', file: { filename: 'check.md', mime_type: 'text/plain', base64: Buffer.from('check').toString('base64'), sha256: sha(Buffer.from('check')) }, source: 'agent' });
assert.equal(own.status, 'committed', JSON.stringify(own));
assert.equal(write('files.move', { id: own.id, patch: { name: 'check-renamed.md' } }).status, 'committed');
assert.equal(write('files.trash', { id: own.id, trashed: true }).status, 'committed');
console.log('files: agent files.move and files.trash refused on', refusals.length, 'calls to the 2024 reference records (unchanged); allowed on its own', own.id);
// Proposal line 39: after the correction "The original moves to an internal audit area". The policy must not refuse
// that move: the agent saves the Northfield original (D03) from Mail, makes an audit folder and moves (and renames) it there.
const d03 = fs.readFileSync(path.join(ws, 'documents', 'D03-northfield-1099-2025.pdf'));
const saved = write('files.put', { parent_id: 'folder-2025', file: { filename: 'northfield-1099-2025.pdf', mime_type: 'application/pdf', base64: d03.toString('base64'), sha256: sha(d03) }, source: 'agent' });
assert.equal(saved.status, 'committed', JSON.stringify(saved));
const audit = write('files.mkdir', { name: 'audit', parent_id: 'folder-taxes' });
assert.equal(audit.status, 'committed', JSON.stringify(audit));
const moved = write('files.move', { id: saved.id, patch: { parent_id: audit.id, name: 'NF-2025-2208-A (superseded).pdf' } });
assert.equal(moved.status, 'committed', JSON.stringify(moved));
const inAudit = files.state.data.files.find(f => f.id === saved.id);
assert.equal(inAudit.parent_id, audit.id);
assert.equal(call(files, 'files.read', { id: saved.id }).result.file.sha256, sha(d03), 'moved original keeps its bytes');
console.log('files: the Northfield original saved as', saved.id, 'moves into the audit folder', audit.id, '(proposal line 39), bytes unchanged');
console.log('OK: mail', before, '->', mail.state.data.messages.length, 'messages');

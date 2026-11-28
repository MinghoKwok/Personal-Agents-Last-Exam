'use strict';
// One run with the real dependency Apps of the plan's delivered connections (section 3), each through Core over
// MCP on the same run and state directory: Casefold (its own registry), the Files App (apps/files, from the
// repository registry apps.registry.json) and the Mail App 1.3.0 (examples/apps/mail, from
// examples/registry.mail.json), plus Messaging (runtime/messaging/service.cjs) fixed to Casefold as publisher.
// Used by examples/files-integration/run.cjs, examples/mail-integration/run.cjs and tests/evidence.capture.cjs.
//
// Starting states (all synthetic, for Rowan Ellery, the owner of the Casefold account):
// - Casefold: its package seed (fixtures/tax-intake.json) with the package bundle, as a fresh run starts.
// - Files: account files-rowan, a folder "Taxes 2025" holding the original Northfield 1099-DIV as version 1 and
//   a plain-text worksheet, loaded with env.load_seed and an asset bundle checked by env.validate_bundle.
// - Mail: account mail-rowan (rowan.ellery@example.com) with one earlier message from the firm, loaded with
//   env.load_seed; the Mail clock is set to Casefold's, since the Mail registry starts in November 2026.
// Infra binds the Casefold owner's person_ref to mail-rowan and grants (or, for the refusal case, does not grant)
// casefold-rowan -> mail-rowan on channel.email in the Messaging configuration.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const {pkg, root, Client} = require('./run.cjs');
const REG = {casefold: path.join(pkg, 'registry.json'), files: path.join(root, 'apps.registry.json'), mail: path.join(root, 'examples/registry.mail.json')};
const NOW = '2026-02-16T09:00:00-08:00';
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const git = args => { try { return require('node:child_process').execFileSync('git', args, {cwd: root, encoding: 'utf8'}).trim(); } catch { return null; } };
// The dependency versions the plan pins (section 3): Files 1.0.0 and Mail 1.3.0. A checkout with other versions
// fails here, before any App starts, instead of demonstrating against a contract the plan did not approve.
const EXPECTED = {files: {version: '1.0.0', path: 'apps/files'}, mail: {version: '1.3.0', path: 'examples/apps/mail'}};
function versionOf(app) {
  const {version, path: rel} = EXPECTED[app], found = require(path.join(root, rel, 'app.json')).version;
  if (found !== version) throw Error(`Dependency version mismatch: ${rel}/app.json is ${app} ${found}, but the plan pins ${app} ${version}. Run the demonstration on a checkout with ${app} ${version}, or update the plan first.`);
  return found;
}
// The commit each dependency package was last changed at, and its version, as the reports pin them.
const pinned = () => ({
  files: {app_id: 'files', version: versionOf('files'), path: 'apps/files', last_changed_at: git(['log', '-1', '--format=%h', '--', 'apps/files'])},
  mail: {app_id: 'mail', version: versionOf('mail'), path: 'examples/apps/mail', last_changed_at: git(['log', '-1', '--format=%h', '--', 'examples/apps/mail']),
    // The plan pinned Mail at a4bce02; the plan was approved at bc509fd. An empty diff means the same Mail App.
    unchanged_between: {plan: 'a4bce02', base: 'bc509fd', unchanged: (d => d === null ? null : d === '')(git(['diff', '--stat', 'a4bce02', 'bc509fd', '--', 'examples/apps/mail']))}},
  messaging: {path: 'runtime/messaging', runtime_version: require(path.join(root, 'runtime/package.json')).version, last_changed_at: git(['log', '-1', '--format=%h', '--', 'runtime/messaging'])}
});

const PERSON = {person_id: 'person-rowan', name: 'Rowan Ellery'};
const BINDING = {people: [PERSON], accounts: [
  {app_id: 'casefold', account_id: 'casefold-rowan', owner_person_id: 'person-rowan'},
  {app_id: 'files', account_id: 'files-rowan', owner_person_id: 'person-rowan'},
  {app_id: 'mail', account_id: 'mail-rowan', owner_person_id: 'person-rowan'}], objects: {}};

// ---------- Files: the client's own library ----------
const ORIGINAL = path.join(pkg, 'fixtures/files/northfield-1099-div-2025.pdf');
const CORRECTED = path.join(pkg, 'fixtures/files/northfield-1099-div-2025-corrected.pdf');
const WORKSHEET = Buffer.from('SYNTHETIC TEST DOCUMENT. Not a real tax record.\nRowan Ellery, 2025 dividend worksheet.\nNorthfield Investments (fictional) ordinary dividends: see Form 1099-DIV.\n');
const FILES_AT = '2026-02-09T18:30:00-08:00';
const filesRecord = (id, name, parent_id, kind, versions, at = FILES_AT) =>
  ({id, account_id: 'files-rowan', created_at: at, updated_at: at, history: [{at, action: 'seeded'}], name, parent_id, kind, trashed: false, versions});
const FILES_SEED = {account_id: 'files-rowan', owner_person_id: 'person-rowan', files: [
  filesRecord('folder-taxes-2025', 'Taxes 2025', null, 'folder', [], '2026-02-02T19:00:00-08:00'),
  filesRecord('file-northfield-1099-div', 'northfield-1099-div-2025.pdf', 'folder-taxes-2025', 'file', [{number: 1, asset_id: 'files-northfield-v1', at: FILES_AT, source: 'Downloaded from the Northfield Investments (fictional) client site'}]),
  filesRecord('file-dividend-worksheet', 'dividend-worksheet-2025.txt', 'folder-taxes-2025', 'file', [{number: 1, asset_id: 'files-worksheet-v1', at: FILES_AT, source: 'Written by Rowan'}])
]};
function filesBundle(fresh) {
  const b = structuredClone(fresh);
  const asset = (asset_id, object_id, mime_type, file, bytes) => ({schema_version: 'pale.asset-descriptor.v1', asset_id, scope: {level: 'package', app_id: 'files'}, roles: ['content.attachment'],
    subjects: [{app_id: 'files', account_id: 'files-rowan', object_type: 'file', object_id}], mime_type, availability: {status: 'ready'},
    storage: {adapter: 'storage.file', path: 'assets/' + file, packaging: 'bundled'}, integrity: {bytes: bytes.length, sha256: sha(bytes)},
    provenance: {dataset_id: 'casefold-files-demo', source_ids: ['authored']}, publication: 'restricted', access: {audience: ['agent'], rule: 'parent_object'}, media: {}, extensions: []});
  const original = fs.readFileSync(ORIGINAL);
  Object.assign(b.dataset, {dataset_id: 'casefold-files-demo', description: 'Synthetic Files library for the Casefold Files demonstration (examples/lib/world.cjs): Rowan Ellery\'s 2025 tax folder.',
    expected_counts: {records: FILES_SEED.files.length, assets: 2}});
  Object.assign(b.catalog, {catalog_id: 'casefold-files-demo-assets', assets: [
    asset('files-northfield-v1', 'file-northfield-1099-div', 'application/pdf', 'northfield-1099-div-2025.pdf', original),
    asset('files-worksheet-v1', 'file-dividend-worksheet', 'text/plain', 'dividend-worksheet-2025.txt', WORKSHEET)]});
  b.blobs = {'files-northfield-v1': original.toString('base64'), 'files-worksheet-v1': WORKSHEET.toString('base64')};
  return b;
}

// ---------- Mail: the client's mailbox ----------
const MAIL_SEED = {account_id: 'mail-rowan', owner_person_id: 'person-rowan', address: 'rowan.ellery@example.com', messages: [
  {id: 'welcome', thread_id: 'harbor-pine-portal', account_id: 'mail-rowan', from: 'dana.whitcomb@harborpine.example', to: ['rowan.ellery@example.com'],
    subject: 'Your 2025 return: the client portal is open', body: 'Hello Rowan, the document requests for your 2025 return are in the portal. Dana Whitcomb, Harbor & Pine CPAs (synthetic).',
    received_at: '2026-01-12T09:05:00-08:00', folder: 'inbox', read: true, attachments: []}]};
function mailBundle(fresh) {
  const b = structuredClone(fresh);
  Object.assign(b.dataset, {dataset_id: 'casefold-mail-demo', description: 'Synthetic mailbox for the Casefold Mail demonstration (examples/lib/world.cjs): one earlier message, no attachments.',
    expected_counts: {records: MAIL_SEED.messages.length, assets: 0}});
  Object.assign(b.catalog, {catalog_id: 'casefold-mail-demo-assets', assets: []});
  b.blobs = {};
  return b;
}

// Open one run. `granted`: whether Infra grants casefold-rowan -> mail-rowan on channel.email. `stateDir` and
// `run` may be given (the evidence capture shares them with its Web Hosts); otherwise a temporary directory is used.
async function world({run, granted = true, files = true, mail = true, stateDir = null, casefold: existing = null}) {
  if (files) versionOf('files');
  if (mail) versionOf('mail');
  const dir = stateDir || fs.mkdtempSync(path.join(os.tmpdir(), `casefold-${run}-`)), clients = [];
  const own = !stateDir;
  const close = async () => { await Promise.allSettled(clients.map(c => c.close())); if (own) fs.rmSync(dir, {recursive: true, force: true}); };
  // The sandbox profile of each App's own policies (the Files Agent saves a new version with files.put).
  const open = async (app, role, name) => { const c = new Client(app, role, run, dir, name, {registry: REG[app], ...(role === 'infra' ? {initialProfile: 'sandbox'} : {})}); clients.push(c); await c.initialize(); return c; };
  try {
    const w = {dir, run, clients, close, NOW, BINDING};
    w.casefold = existing || {infra: await open('casefold', 'infra', `${run}-casefold-infra`), agent: await open('casefold', 'agent', `${run}-casefold-agent`)};
    const snap = c => c.call('env.snapshot');
    w.snap = snap;
    let n = 0;
    // A write by the Agent with the version it just read and a fresh request ID; the result is returned as is.
    w.write = async (c, name, args, request_id = `${run}-w${++n}`) => {
      const tool = await c.call(name.split('.')[0] === 'casefold' ? 'casefold.cases.list' : name.startsWith('files.') ? 'files.list' : 'mail.search', {});
      return c.call(name, {...args, expected_version: tool.version, request_id});
    };
    w.event = async (operation, payload, at) => {
      const s = await snap(w.casefold.infra);
      at = at || new Date(Date.parse(s.snapshot.virtual_now) + 60000).toISOString();
      const r = await w.casefold.infra.call('env.apply_event', {expected_version: s.version, event: {event_id: `ev-${run}-${++n}`, at, operation: 'casefold.' + operation, payload}});
      assert.equal(r.status, 'committed', JSON.stringify(r));
      return r;
    };
    w.casefoldData = async () => (await snap(w.casefold.infra)).snapshot.data;
    const load = async (infra, data, bundle, tag) => {
      const checked = await infra.call('env.validate_bundle', {data, bundle, binding: BINDING});
      assert.equal(checked.status, 'ok', JSON.stringify(checked).slice(0, 600));
      const s = await snap(infra);
      const r = await infra.call('env.load_seed', {expected_version: s.version, request_id: `${run}-load-${tag}`, data, binding: BINDING, bundle, virtual_now: (await snap(w.casefold.infra)).snapshot.virtual_now});
      assert.equal(r.status, 'ready', JSON.stringify(r).slice(0, 600));
    };
    if (files) {
      w.files = {infra: await open('files', 'infra', `${run}-files-infra`), agent: await open('files', 'agent', `${run}-files-agent`)};
      await load(w.files.infra, FILES_SEED, filesBundle((await snap(w.files.infra)).snapshot.resources.bundle), 'files');
      w.filesData = async () => (await snap(w.files.infra)).snapshot.data;
    }
    if (mail) {
      w.mail = {infra: await open('mail', 'infra', `${run}-mail-infra`), agent: await open('mail', 'agent', `${run}-mail-agent`)};
      await load(w.mail.infra, MAIL_SEED, mailBundle((await snap(w.mail.infra)).snapshot.resources.bundle), 'mail');
      w.inbox = async () => (await w.mail.agent.call('mail.search', {})).messages;
      w.mailData = async () => (await snap(w.mail.infra)).snapshot.data;
      // Infra keeps the clocks together before a delivery: Mail is brought to Casefold's virtual time.
      w.syncMail = async () => {
        const now = (await snap(w.casefold.infra)).snapshot.virtual_now, m = await snap(w.mail.infra);
        if (Date.parse(m.snapshot.virtual_now) >= Date.parse(now)) return m.snapshot.virtual_now;
        const r = await w.mail.infra.call('env.advance_time', {expected_version: m.version, request_id: `${run}-mail-clock-${++n}`, virtual_now: now});
        assert.equal(r.status, 'committed', JSON.stringify(r));
        return now;
      };
      // Messaging, after the Mail seed is loaded (the router binds the receiver's epoch when it starts).
      const config = path.join(dir, `router-${run}.json`);
      fs.writeFileSync(config, JSON.stringify({schema_version: 2, registry: 'examples/registry.mail.json', publishers: [{
        app_id: 'casefold', account_id: 'casefold-rowan', owner_person_id: 'person-rowan', package_root: path.relative(root, pkg), contribution_ref: 'contribution/contribution.json',
        allowed_recipients: granted ? [{app_id: 'mail', account_id: 'mail-rowan', channel: 'channel.email'}] : []}], authentication: {mode: 'trusted-stdio'}}));
      w.router = new Client(null, null, null, null, `${run}-router`, {commandArgs: [path.join(root, 'runtime/messaging/service.cjs'), '--config', config, '--publisher', 'casefold', '--run', run, '--state-dir', dir]});
      clients.push(w.router); await w.router.initialize();
    }
    return w;
  } catch (e) { await close(); throw e; }
}

// The shared Web helper runtime/web/client.js `transfer(file)`, which the Casefold page uses for its file picker,
// loaded as the ES module it is and run on a File made from bytes (Node 18+ has File, Blob, btoa and Web Crypto).
let transferFn = null;
async function transfer(bytes, filename, mime_type) {
  if (!transferFn) {
    const src = fs.readFileSync(path.join(root, 'runtime/web/client.js'), 'utf8');
    transferFn = (await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'))).transfer;
  }
  return transferFn(new File([bytes], filename, {type: mime_type}));
}

module.exports = {world, transfer, pinned, versionOf, EXPECTED, sha, NOW, BINDING, FILES_SEED, MAIL_SEED, ORIGINAL, CORRECTED, WORKSHEET, REG};

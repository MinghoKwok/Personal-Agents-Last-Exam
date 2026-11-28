'use strict';
// One logged history, replayed through Casefold's own code. Shared by the scenario fixtures
// (scripts/build-fixtures.cjs), the delivery dataset (scripts/generate-dataset.cjs) and the selection script
// (scripts/select-history.cjs), so a generated seed and a selected one are made by exactly the same steps.
//
// An action is one of:
//   { at, type: 'open_case', case: { case_id, title, cutoff, late_submission_policy, access: [{ actor, level }] } }
//   { at, type: 'tool', name, args }      an Agent call; a file in submissions.add names its bytes by `path`
//   { at, type: 'event', event }          a firm event (Infra), with its event_id
// Casefold has no event that opens a case (the plan's events all act on an existing case), so a case opening is
// the one seed record a history adds directly: its first status, access and cutoff entries, with the next seq
// numbers, exactly as the seed replay (src/model.cjs) requires them.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const plugin = require('../../plugin.cjs');
const R = require('../../src/rules.cjs');
const F = require('../../src/files.cjs');
const { compile } = require('../../tests/schema-validator.cjs');
const ROOT = path.resolve(__dirname, '../..');
const APP = 'casefold';
const seedValid = compile(require('../../schemas/seed.schema.json'), path.join(ROOT, 'schemas'));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const json = v => JSON.stringify(v, null, 1) + '\n';

// The asset ID Core gives a file stored at run time (runtime/core/attachment-context.cjs).
const coreAssetId = (accountId, objectId, filename, digest) =>
  'att-' + sha(Buffer.from(JSON.stringify([APP, accountId, 'submission', objectId, filename, digest]))).slice(0, 40);

function openCase(data, at, spec) {
  if (data.cases.some(c => c.case_id === spec.case_id)) throw Error(`Case ${spec.case_id} already exists`);
  let seq = R.nextSeq(data);
  const c = {
    case_id: spec.case_id, title: spec.title, status: 'open', opened_at: at, closed_at: null,
    status_history: [{ status: 'open', at, seq: seq++ }], cutoff: null, cutoff_history: [],
    late_submission_policy: spec.late_submission_policy ?? null, access: [], access_history: []
  };
  for (const a of spec.access) {
    const entry = { actor: a.actor, level: a.level, changed_at: at, seq: seq++ };
    c.access.push({ ...entry });
    c.access_history.push({ ...entry });
  }
  if (spec.cutoff) { c.cutoff = spec.cutoff; c.cutoff_history.push({ cutoff: spec.cutoff, set_at: at, seq: seq++ }); }
  data.cases.push(c);
}

// The state of one history: business data plus the stored bytes, keyed by asset ID, each with the package path
// its bytes come from. `bytesOf(rel)` returns the bytes of a package path.
function state(base, binding, initialBlobs = {}) {
  return { data: structuredClone(base), blobs: structuredClone(initialBlobs), binding };
}
function ctxFor(st, at, role, bytesByDigest) {
  return {
    app_id: APP, role, virtual_now: at, binding: structuredClone(st.binding),
    assets: {
      read(id) { const b = st.blobs[id]; return { filename: b.filename, mime_type: b.mime_type, base64: b.base64, sha256: b.sha256, media: structuredClone(b.media) }; },
      add({ object_id, files }) {
        return files.map(f => {
          const id = coreAssetId(st.data.account_id, object_id, f.filename, f.sha256);
          st.blobs[id] = { path: bytesByDigest.get(f.sha256), filename: f.filename, mime_type: f.mime_type, base64: f.base64, sha256: f.sha256, media: structuredClone(f.media || {}) };
          return id;
        });
      }
    }
  };
}
// Apply one action. Returns the tool result (or null).
function apply(st, action, bytesOf) {
  if (action.type === 'open_case') { openCase(st.data, action.at, action.case); return null; }
  if (action.type === 'event') {
    st.data = plugin.applyEvent(ctxFor(st, action.at, 'infra', new Map()), structuredClone(st.data), structuredClone(action.event));
    return null;
  }
  const args = structuredClone(action.args);
  const byDigest = new Map();
  if (args.files) args.files = args.files.map(f => {
    const bytes = bytesOf(f.path);
    byDigest.set(sha(bytes), f.path);
    return { filename: f.filename, mime_type: f.mime_type, base64: bytes.toString('base64') };
  });
  const tool = require('../../tools.json').find(t => t.name === action.name);
  const full = tool.read_only ? args : { expected_version: { epoch: 1, revision: 0 }, request_id: 'history', ...args };
  const out = plugin.handleTool(ctxFor(st, action.at, 'agent', byDigest), structuredClone(st.data), action.name, full);
  st.data = out.data;
  return out.result;
}
// Everything a loaded seed must satisfy: the seed schema, validateSeed (the replay), and each file record
// against the bytes it references, within the per-App budget.
function validate(st) {
  if (!seedValid(st.data)) throw Error('Seed schema');
  plugin.validateSeed({ app_id: APP, role: 'infra', binding: st.binding }, st.data);
  const files = st.data.submissions.flatMap(s => s.files);
  for (const f of files) {
    const b = st.blobs[f.asset_id];
    if (!b) throw Error(`${f.file_id}: no stored bytes`);
    const bytes = Buffer.from(b.base64, 'base64');
    if (bytes.length !== f.size || sha(bytes) !== f.sha256 || b.mime_type !== f.mime_type || !F.matches(bytes, f.mime_type)) throw Error(`${f.file_id}: record differs from its bytes`);
  }
  const bytes = files.reduce((n, f) => n + f.size, 0);
  if (files.length > F.BUDGET.assets || bytes > F.BUDGET.bytes) throw Error(`${files.length} files, ${bytes} bytes: over the per-App budget`);
}

// A loadable bundle for env.load_seed and env.validate_bundle: the dataset record, one package-scope catalog
// entry per stored file and the bytes.
function bundle(st, { dataset_id, description, source }) {
  const assets = [], blobs = {};
  for (const s of st.data.submissions) for (const f of s.files) {
    const b = st.blobs[f.asset_id];
    assets.push({
      schema_version: 'pale.asset-descriptor.v1', asset_id: f.asset_id, scope: { level: 'package', app_id: APP },
      roles: ['content.attachment'], subjects: [{ app_id: APP, account_id: st.data.account_id, object_type: 'submission', object_id: s.submission_id }],
      mime_type: f.mime_type, availability: { status: 'ready' }, storage: { adapter: 'storage.file', path: b.path, packaging: 'bundled' },
      integrity: { bytes: f.size, sha256: f.sha256 }, provenance: { dataset_id, source_ids: [source.source_id] },
      publication: 'restricted', access: { audience: ['agent'], rule: 'parent_object' }, media: structuredClone(b.media), extensions: []
    });
    blobs[f.asset_id] = b.base64;
  }
  const dataset = {
    schema_version: 'pale.dataset.v1', dataset_id, version: '0.1.0', description, record_source_ids: [source.source_id], sources: [source],
    transformations: ['Timestamps in the firm time zone; file sizes and SHA-256 computed from the bytes; asset IDs as Core gives them at run time.'],
    expected_counts: { records: plugin.records(st.data).length, assets: assets.length },
    quality_policy: { duplicate_records: 'reject', duplicate_assets: 'allow', missing_assets: 'allow_declared' },
    review: { status: 'pending', reviewer: null, notes: 'Automatic checks do not replace human provenance and realism review.' }
  };
  return { dataset, catalog: { schema_version: 'pale.asset-catalog.v1', catalog_id: dataset_id + '-assets', app_id: APP, dataset_ref: 'dataset.json', assets, extensions: [] }, blobs };
}

// Package assets of a base seed (contribution/assets.catalog.json), as initial blobs.
function packageBlobs(seed) {
  const owners = new Set(seed.submissions.map(s => s.submission_id)), out = {};
  for (const a of require('../../contribution/assets.catalog.json').assets) {
    if (!a.subjects.some(s => owners.has(s.object_id))) continue;
    const bytes = fs.readFileSync(path.join(ROOT, a.storage.path));
    out[a.asset_id] = { path: a.storage.path, filename: path.basename(a.storage.path), mime_type: a.mime_type, base64: bytes.toString('base64'), sha256: a.integrity.sha256, media: structuredClone(a.media) };
  }
  return out;
}

// A cut time: an RFC 3339 date-time with an explicit offset or Z (2026-06-15T09:00:00-07:00,
// 2026-06-15T16:00:00Z, fractional seconds allowed). A date alone, a time without an offset and any other
// form Date.parse happens to read are refused, as is an impossible date (2026-02-30) or time (24:00). Returns
// epoch milliseconds.
const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?(Z|([+-])(\d{2}):(\d{2}))$/;
function parseCut(value) {
  const m = typeof value === 'string' ? RFC3339.exec(value) : null;
  if (!m) throw Error(`as-of must be an RFC 3339 date-time with an offset or Z, such as 2026-06-15T09:00:00-07:00; got ${JSON.stringify(value)}`);
  const [y, mo, d, h, mi, sec] = m.slice(1, 7).map(Number);
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (mo < 1 || mo > 12 || d < 1 || d > days || h > 23 || mi > 59 || sec > 59 || (m[9] && (Number(m[10]) > 23 || Number(m[11]) > 59))) throw Error(`as-of is not a valid date-time: ${value}`);
  return Date.parse(value);
}

// Replay a stored history (a directory with base.json, binding.json and actions.json) up to a time.
//   through: actions dated at or before the time; before: strictly before it (Date.parse(at) < cut).
function replay(dir, asOf, { mode = 'through' } = {}) {
  if (!['through', 'before'].includes(mode)) throw Error('mode must be through or before');
  const cut = parseCut(asOf);
  const read = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const base = read('base.json'), log = read('actions.json');
  const st = state(base, read('binding.json'), packageBlobs(base));
  const kept = at => mode === 'before' ? Date.parse(at) < cut : Date.parse(at) <= cut;
  for (const a of log.actions) {
    if (!kept(a.at)) break;
    apply(st, a, rel => fs.readFileSync(path.join(ROOT, rel)));
  }
  // Only the stored bytes of submissions that exist at the cut.
  const live = new Set(st.data.submissions.flatMap(s => s.files.map(f => f.asset_id)));
  st.blobs = Object.fromEntries(Object.entries(st.blobs).filter(([id]) => live.has(id)));
  validate(st);
  return { st, log };
}

// The engine for writing a history: an agenda of steps run in time order (ties in the order they were
// scheduled). Every executed step is logged as an action and the state is validated after it.
function engine({ base, binding, eventPrefix, start, end, initialBlobs = {} }) {
  const st = state(base, binding, initialBlobs);
  const actions = [], agenda = [], docs = new Map();
  let order = 0, now = start, events = 0;
  const bytesOf = rel => docs.get(rel) || fs.readFileSync(path.join(ROOT, rel));
  const step = action => { const result = apply(st, action, bytesOf); validate(st); actions.push(action); return result; };
  const api = {
    st, docs,
    get data() { return st.data; },
    get now() { return now; },
    at(when, fn) { agenda.push({ when, order: order++, fn }); },
    file(rel, bytes) { if (docs.has(rel) && !docs.get(rel).equals(bytes)) throw Error('Two documents at ' + rel); docs.set(rel, bytes); return rel; },
    open(spec) { step({ at: now, type: 'open_case', case: spec }); },
    call(name, args) { return step({ at: now, type: 'tool', name: `${APP}.${name}`, args }); },
    event(operation, payload) { step({ at: now, type: 'event', event: { event_id: `${eventPrefix}-${String(++events).padStart(4, '0')}`, at: now, operation: `${APP}.${operation}`, payload } }); },
    // An Infra event with its own event ID (a notice's delivery result is recorded as dlv-<notice ID>, as the
    // publisher records it), so it does not renumber the firm's events.
    infra(event_id, operation, payload) { step({ at: now, type: 'event', event: { event_id, at: now, operation: `${APP}.${operation}`, payload } }); },
    run() {
      while (agenda.length) {
        agenda.sort((a, b) => Date.parse(a.when) - Date.parse(b.when) || a.order - b.order);
        const next = agenda.shift();
        if (end && Date.parse(next.when) > Date.parse(end)) continue;   // after the window: has not happened yet
        if (Date.parse(next.when) < Date.parse(now)) throw Error('Agenda went backwards at ' + next.when);
        now = next.when;
        next.fn();
      }
      return { st, actions, docs };
    }
  };
  return api;
}

// The files a history directory holds: base, binding, the action log, the final seed and each document.
function outputs(rel, { base, binding, header, actions, st, docs }) {
  const out = new Map();
  out.set(`${rel}/base.json`, json(base));
  out.set(`${rel}/binding.json`, json(binding));
  out.set(`${rel}/actions.json`, json({ ...header, actions }));
  out.set(`${rel}/seed.json`, json(st.data));
  for (const [p, bytes] of [...docs].sort(([a], [b]) => a.localeCompare(b))) out.set(p, bytes);
  return out;
}
// Files under `strayRoots` (each a directory such as datasets/<family>/files) that the map does not hold.
function strays(files, strayRoots) {
  const out = [];
  const walk = rel => {
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p)) return;
    for (const e of fs.readdirSync(p, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(r); else if (!files.has(r)) out.push(r);
    }
  };
  for (const root of strayRoots) walk(root);
  return out;
}
// The files/ directory of every history directory under `parent` (datasets, fixtures/scenarios).
const fileDirs = parent => fs.existsSync(path.join(ROOT, parent)) ? fs.readdirSync(path.join(ROOT, parent), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => `${parent}/${e.name}/files`).sort() : [];
// Write or --check a map of package-relative paths to contents (strings or Buffers), byte for byte. Files under
// `strayRoots` that the map does not hold are reported by --check and removed by a write.
function writeOrCheck(files, check, label, { strayRoots = [] } = {}) {
  const drift = [];
  for (const [rel, content] of files) {
    const p = path.join(ROOT, rel), want = Buffer.isBuffer(content) ? content : Buffer.from(content);
    if (check) { if (!fs.existsSync(p) || !fs.readFileSync(p).equals(want)) drift.push(rel); }
    else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, want); }
  }
  const extra = strays(files, strayRoots);
  if (check && extra.length) drift.push(...extra.map(r => `${r} (stray: not produced by the generator)`));
  if (!check) for (const r of extra) { fs.rmSync(path.join(ROOT, r)); console.log(`${label}: removed stray ${r}`); }
  if (drift.length) { console.error(`${label} drift: ` + drift.join(', ')); process.exit(1); }
  console.log(check ? `${label}: up to date (${files.size} files, no stray files).` : `${label}: wrote ${files.size} files.`);
}

// Local wall time in an IANA zone, written with the offset in force then: local(2026, 3, 2, 9, 30).
function zoned(zone) {
  const offsetAt = ms => { const m = /GMT([+-]\d+)(?::(\d+))?/.exec(new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' }).format(new Date(ms))); return m ? Number(m[1]) * 60 + Math.sign(Number(m[1])) * Number(m[2] || 0) : 0; };
  const p = n => String(n).padStart(2, '0');
  const local = (y, mo, d, h = 9, mi = 0) => {
    let off = -480;
    for (let i = 0; i < 2; i++) off = offsetAt(Date.UTC(y, mo - 1, d, h, mi) - off * 60e3);
    const a = Math.abs(off);
    return `${y}-${p(mo)}-${p(d)}T${p(h)}:${p(mi)}:00${off < 0 ? '-' : '+'}${p(Math.floor(a / 60))}:${p(a % 60)}`;
  };
  return { local };
}

module.exports = { ROOT, APP, sha, json, coreAssetId, openCase, state, ctxFor, apply, validate, bundle, packageBlobs, parseCut, replay, engine, outputs, strays, fileDirs, writeOrCheck, zoned };

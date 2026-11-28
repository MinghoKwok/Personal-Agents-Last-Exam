'use strict';
// App-only transaction simulator. Real permissions, persistence, idempotency and MCP are checked by the
// public verifier, tests/core.cjs and examples/runtime-check.cjs. The fake ctx.assets below follows Core's
// contract (runtime/core/attachment-context.cjs): it checks encoding, hash and file signature, names
// assets the way Core does, needs image dimensions, and rolls back with the call.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { compile } = require('./schema-validator.cjs');
const plugin = require('../plugin.cjs');
const app = require('../app.json').app_id;
const tools = require('../tools.json');
const root = path.resolve(__dirname, '..');
const seedValid = compile(require('../schemas/seed.schema.json'), path.join(root, 'schemas'));
const eventValid = compile(require('../schemas/events.schema.json'), path.join(root, 'schemas'));
const input = new Map(tools.map(t => [t.name, compile(t.inputSchema, root)]));
const output = new Map(tools.map(t => [t.name, compile(t.outputSchema, root)]));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const coreError = (code, message) => Object.assign(new Error(message), { code });

function signature(b, type) {
  if (type === 'application/pdf') return b.toString('ascii', 0, 5) === '%PDF-' && /%%EOF\s*$/.test(b.toString('ascii', Math.max(0, b.length - 1024)));
  if (type === 'image/png') return b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (type === 'image/jpeg') return b[0] === 255 && b[1] === 216 && b.at(-1) === 217;
  if (type === 'text/plain') { try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch { return false; } }
  return false;
}
// Package assets of the seed (contribution/assets.catalog.json), as Core loads them.
function packageBlobs(seed) {
  const owners = new Set(seed.submissions.map(s => s.submission_id)), blobs = {};
  for (const a of require('../contribution/assets.catalog.json').assets) {
    if (!a.subjects.some(s => owners.has(s.object_id) && s.account_id === seed.account_id)) continue;
    const bytes = fs.readFileSync(path.join(root, a.storage.path));
    blobs[a.asset_id] = { filename: path.basename(a.storage.path), mime_type: a.mime_type, base64: bytes.toString('base64'), sha256: a.integrity.sha256, media: a.media };
  }
  return blobs;
}

// The consistency check validateSeed cannot do (it never sees bytes): each file record's size, SHA-256 and
// type against the bytes of the asset it references.
function fileProblems(data, blobs) {
  const out = [];
  for (const s of data.submissions) for (const f of s.files) {
    const b = blobs[f.asset_id];
    if (!b) { out.push(`${f.file_id}: no stored bytes`); continue; }
    const bytes = Buffer.from(b.base64, 'base64');
    if (bytes.length !== f.size || sha(bytes) !== f.sha256 || b.mime_type !== f.mime_type || !signature(bytes, f.mime_type)) out.push(`${f.file_id}: size, SHA-256 or type differ from its bytes`);
  }
  return out;
}
function fixture({ seed = require('../fixtures/tax-intake.json'), now = require('../fixtures/clock.json').initial_time, logging = true } = {}) {
  let data = structuredClone(seed);
  let blobs = packageBlobs(seed);
  const logs = [];
  const ctx = { app_id: app, role: 'agent', virtual_now: now, binding: structuredClone(require('../fixtures/binding.json')) };
  if (logging) ctx.log = (step, details = {}) => logs.push({ step, details: structuredClone(details) });
  ctx.assets = {
    read(id) {
      if (!blobs[id]) throw coreError('not_available', 'Attachment is not available to this caller');
      return structuredClone(blobs[id]);
    },
    add({ object_type, object_id, files }) {
      if (!files.length || files.length > 8) throw coreError('invalid_arguments', 'Invalid attachment parent or file count');
      return files.map(file => {
        if (typeof file.filename !== 'string' || !file.filename.length || file.filename.length > 160 || /[\\/\x00-\x1f\x7f]/.test(file.filename) || ['.', '..'].includes(file.filename)) throw coreError('invalid_arguments', 'Invalid attachment filename');
        const bytes = Buffer.from(file.base64, 'base64');
        if (bytes.toString('base64') !== file.base64 || sha(bytes) !== file.sha256 || !signature(bytes, file.mime_type)) throw coreError('invalid_attachment', 'Attachment hash or format mismatch');
        if (file.mime_type.startsWith('image/') && !(Number.isInteger(file.media?.image?.width) && Number.isInteger(file.media?.image?.height))) throw coreError('invalid_bundle', 'Image assets need width and height');
        const id = 'att-' + sha(Buffer.from(JSON.stringify([app, data.account_id, object_type, object_id, file.filename, file.sha256]))).slice(0, 40);
        blobs[id] = structuredClone(file);
        return id;
      });
    }
  };
  function validate(value) {
    assert.ok(seedValid(value), 'Seed schema');
    plugin.validateSeed(ctx, value);
    // Core's post-commit asset checks: every reference resolves, within the per-App budget.
    const refs = plugin.assetReferences(value);
    for (const r of refs) assert.ok(blobs[r.asset_id], 'Asset reference resolves: ' + r.asset_id);
    assert.ok(Object.keys(blobs).length <= 64, 'Asset count budget');
    assert.ok(Object.values(blobs).reduce((n, b) => n + Buffer.from(b.base64, 'base64').length, 0) <= 1048576, 'Asset byte budget');
    assert.equal(plugin.records(value).length, plugin.objects(value).length, 'records() and objects() agree');
    const problems = fileProblems(value, blobs);
    assert.deepEqual(problems, [], 'File records match their stored bytes');
  }
  validate(data);
  // Handlers get the stored data object itself, not a copy, and a failing handler is not rolled back: every
  // handler must check everything before it changes data or stores bytes, so a failure leaves both exactly as
  // they were and tests can compare them (tests/business.test.cjs unchanged). Only a state the handler returned
  // and the checks below refuse is rolled back, as Core does.
  function commit(run) {
    const before = structuredClone(data), beforeBlobs = structuredClone(blobs);
    const next = run();
    try { validate(next); } catch (e) { data = before; blobs = beforeBlobs; throw e; }
    return next;
  }
  let seq = 0;
  return {
    ctx,
    get data() { return structuredClone(data); },
    get blobs() { return structuredClone(blobs); },
    get logs() { return structuredClone(logs); },
    at(time) { ctx.virtual_now = time; },
    call(name, args = {}) {
      const tool = tools.find(t => t.name === name);
      assert.ok(tool, 'Known tool: ' + name);
      const full = tool.read_only ? args : { expected_version: { epoch: 1, revision: seq }, request_id: 'local-' + (seq + 1), ...args };
      assert.ok(input.get(name)(full), 'Input schema: ' + name);
      const before = JSON.stringify(data), beforeBlobs = JSON.stringify(blobs);
      let result;
      const next = commit(() => { const out = plugin.handleTool(ctx, data, name, structuredClone(full)); result = out.result; return out.data; });
      if (tool.read_only) {
        assert.equal(JSON.stringify(next), before, 'Read changed data: ' + name);
        assert.equal(JSON.stringify(blobs), beforeBlobs, 'Read changed bytes: ' + name);
      } else seq++;
      assert.ok(output.get(name)({ ...result, status: tool.read_only ? 'ok' : 'committed', app_id: app, version: { epoch: 1, revision: seq } }), 'Output schema: ' + name);
      data = next;
      return structuredClone(result);
    },
    event(event) {
      assert.ok(eventValid(event), 'Event schema');
      assert.ok(Date.parse(event.at) >= Date.parse(ctx.virtual_now), 'Events never move the clock backwards');
      data = commit(() => plugin.applyEvent({ ...ctx, role: 'infra', virtual_now: event.at }, data, structuredClone(event)));
      ctx.virtual_now = event.at;
      return structuredClone(data);
    }
  };
}
// Numbers a hand-edited seed's records 1 to N (decision 32): by time, then by any seq a record already has, then
// by kind (a case opens before anything reaches it), then by list position. Records a test adds have no seq
// and so follow the existing ones at the same instant. The current access records copy their latest entry.
const KINDS = ['status', 'access', 'cutoff', 'preference', 'revision', 'submission', 'withdrawal', 'waiver', 'note', 'decision'];
function sequence(d) {
  const all = [];
  const add = (kind, list, key) => list.forEach(rec => all.push({ kind, rec, at: Date.parse(rec[key]), i: all.length }));
  for (const c of d.cases) { add('status', c.status_history, 'at'); add('access', c.access_history, 'changed_at'); add('cutoff', c.cutoff_history, 'set_at'); }
  add('preference', d.preferences.history, 'changed_at');
  for (const r of d.requests) add('revision', r.revisions, 'created_at');
  add('submission', d.submissions, 'submitted_at'); add('withdrawal', d.withdrawals, 'withdrawn_at');
  add('waiver', d.waiver_requests, 'requested_at'); add('note', d.notes, 'posted_at'); add('decision', d.decisions, 'decided_at');
  all.sort((a, b) => a.at - b.at || (a.rec.seq ?? Infinity) - (b.rec.seq ?? Infinity) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.i - b.i);
  all.forEach((x, i) => { x.rec.seq = i + 1; });
  for (const c of d.cases) for (const a of c.access) {
    const last = c.access_history.filter(h => h.actor === a.actor).at(-1);
    if (last) a.seq = last.seq;
  }
  return d;
}
// A file from fixtures/files/ (or any package path) as submissions.add input.
function file(rel, mime_type, extra = {}) {
  const bytes = fs.readFileSync(path.join(root, rel));
  return { filename: path.basename(rel), mime_type, base64: bytes.toString('base64'), ...extra };
}
const bytesOf = rel => fs.readFileSync(path.join(root, rel));
module.exports = { fixture, file, bytesOf, sha, fileProblems, packageBlobs, sequence };

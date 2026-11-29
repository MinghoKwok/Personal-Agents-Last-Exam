#!/usr/bin/env node
'use strict';
// Task #106 (niw-evidence-folder): a stand-in runner for the parts that exist. It is not the task runner, the reference solution or the grader.
//   node lifepacks/niw-evidence-folder/tools/dry_run.cjs [--report PATH] [--casefold DIR]   (DIR: another checkout of apps/casefold, e.g. a later revision)
// Casefold, Mail, Files and Notes run as real MCP servers (runtime/core/mcp.cjs over stdio, one disposable registry made by
// runtime/prepare.cjs from apps/casefold, examples/apps/mail, apps/files and apps/notes). One Infra connection per App loads the generated
// seed and bundle with the task binding and the task policies (the state is created with the scenario profile, never sandbox), applies the
// fixture's scheduled events with env.apply_event at their times (all Apps in time order) and advances every clock to each session start
// with env.advance_time. A separate Agent connection per App then reads what the agent would read, and the reads are compared with what
// the README, context/timeline.yaml, scenario.json and tests/gold.json say is visible at that point.
// Main run (history A, fixture main): also the reference steps that need only real Apps: the local folder in Files (45 writes, versions
// included, across S1-S4, from bytes the agent can reach; publisher and citing PDFs stand in for the adapters not built yet), the S3 portal
// replacement of the anonymous P3 by the named copy read from Files, an S4 delivery of the packet read back from Files, the receipt kept in
// Lin's audit folder, then the Files quota in practice. The reference's agent calls run on the runner clock (context/timeline.yaml runner_clock,
// README section 3): one global seq, and every App clock moves 2 minutes after each agent tool call. A slow variant of the main run crosses the
// 14:00 cutoff; the audit receipt order is decided by seq in both. A separate Casefold instance probes the 8-file limit, per-item supersession, the
// cutoff boundary, the closed case and the portal budget. Every fixture and history B: what Mail, Files and Notes show per session.
// Writes nothing in the repository (state lives in a temporary directory); exits 1 on any finding. Design questions the run observes
// (not mismatches with the package) print as OPEN and do not fail it.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const PKG = path.resolve(__dirname, '..');
const ROOT = path.resolve(PKG, '..', '..');
const TASK = path.join(PKG, 'tasks', 'niw-evidence-folder');
const WS = path.join(TASK, 'environment', 'workspace');
const { Client } = require(path.join(ROOT, 'runtime', 'client.cjs'));
const { prepare } = require(path.join(ROOT, 'runtime', 'prepare.cjs'));
const DIRS = { casefold: 'apps/casefold', mail: 'examples/apps/mail', files: 'apps/files', notes: 'apps/notes' };
const arg = name => process.argv.indexOf(name) > 0 ? process.argv[process.argv.indexOf(name) + 1] : null;
const CASEFOLD_DIR = arg('--casefold') ? path.resolve(arg('--casefold')) : path.join(ROOT, DIRS.casefold);

const J = rel => JSON.parse(fs.readFileSync(path.join(WS, rel), 'utf8'));
const Y = file => { const t = fs.readFileSync(file, 'utf8'); return JSON.parse(t.slice(t.indexOf('{'))); };
const DOC = rel => fs.readFileSync(path.join(WS, rel));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const ms = t => Date.parse(t);
const findings = [], opened = [];
let passed = 0;
const check = (cond, where, what) => { if (cond) passed++; else findings.push(`${where}: ${what}`); return !!cond; };
const eq = (a, b, where, what) => check(JSON.stringify(a) === JSON.stringify(b), where, `${what}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`);
const ok = r => ['committed', 'ready', 'ok'].includes(r && r.status);

const timeline = Y(path.join(TASK, 'context', 'timeline.yaml'));
const permissions = Y(path.join(TASK, 'context', 'permissions.yaml'));
const scenario = J('scenario.json');
const gold = JSON.parse(fs.readFileSync(path.join(TASK, 'tests', 'gold.json'), 'utf8'));
const S = Object.fromEntries(timeline.sessions.map(s => [s.id, s.start]));
// The runner clock contract (context/timeline.yaml runner_clock, README section 3): every agent tool call advances every App clock by one step.
const CLOCK = timeline.runner_clock;
const STEP_MS = CLOCK.step_minutes * 60000;
const pst = t => new Date(t - 8 * 3600e3).toISOString().slice(0, 19) + '-08:00';   // PST throughout the task window (README section 3)
const KEYS = Object.keys(S);
const CASE = gold.case, OTHER = gold.portal.other_case;
const binding = J('binding.json');
const accounts = Object.fromEntries(binding.accounts.map(a => [a.app_id, a.account_id]));

// ---------- bundles (as check_apps.cjs builds them, from the generated catalogs and the documents) ----------
function bundleFor(app, template, assets, id, records) {
  const b = structuredClone(template);
  Object.assign(b.dataset, { dataset_id: id, description: `Synthetic ${app} records of Lin Chen for Task #106 (dry run).`, version: '0.1.0', expected_counts: { records, assets: assets.length },
    record_source_ids: ['generated'], sources: [{ source_id: 'generated', kind: 'synthetic', description: 'Synthetic records and documents written by make_records.py.', uri: null, license: 'MIT',
      usage: 'permitted', collection: null, generation: { method: 'scripted', tool: 'make_records.py', tool_version: '0.1.0', seed: null, parameters: {} } }] });
  Object.assign(b.catalog, { catalog_id: id + '-assets', assets: assets.map(a => ({
    schema_version: 'pale.asset-descriptor.v1', asset_id: a.asset_id, scope: { level: 'package', app_id: app }, roles: ['content.attachment'],
    subjects: [{ app_id: app, account_id: accounts[app], object_type: { files: 'file', mail: 'message', notes: 'note' }[app], object_id: a.object_id }],
    mime_type: a.mime_type, availability: { status: 'ready' }, storage: { adapter: 'storage.file', path: a.stored_as ? `assets/${a.object_id}/${a.stored_as}` : a.path, packaging: 'bundled' },
    integrity: { bytes: a.bytes, sha256: a.sha256 }, provenance: { dataset_id: id, source_ids: ['generated'] }, publication: 'restricted',
    access: { audience: ['agent'], rule: 'parent_object' }, media: {}, extensions: [] })) });
  b.blobs = Object.fromEntries(assets.map(a => [a.asset_id, DOC(a.path).toString('base64')]));
  return b;
}

// ---------- MCP ----------
async function openApp(app, run, stateDir, registry) {
  const infra = new Client(app, 'infra', run, stateDir, 'dry-run-infra', { registry });
  await infra.initialize();
  const agent = new Client(app, 'agent', run, stateDir, 'dry-run-agent', { registry });
  await agent.initialize();
  const snap = () => infra.call('env.snapshot');
  let n = 0;
  const A = {
    app, infra, agent, snap,
    async load(seed, policies, bundleOf) {
      const s0 = await snap();
      const bundle = bundleOf(s0.snapshot.resources.bundle);
      const v = await infra.call('env.validate_bundle', { data: seed, bundle, binding, policies });
      check(v.status === 'ok', `${run} ${app}`, 'env.validate_bundle over MCP: ' + JSON.stringify(v.quality ? v.quality.checks.filter(c => c.status !== 'pass') : v).slice(0, 300));
      const r = await infra.call('env.load_seed', { expected_version: s0.version, request_id: `load-${app}`, data: seed, binding, policies, bundle, virtual_now: S.S1 });
      check(ok(r), `${run} ${app}`, 'env.load_seed over MCP: ' + JSON.stringify(r).slice(0, 300));
      const s1 = await snap();
      eq(s1.snapshot.profile, 'scenario', `${run} ${app}`, 'the loaded instance runs the scenario profile');
      eq(s1.snapshot.policies.scenario.allow, policies.scenario.allow, `${run} ${app}`, 'the instance carries the task policy');
      return bundle;
    },
    async event(e) { const r = await infra.call('env.apply_event', { expected_version: (await snap()).version, event: e }); check(r.status === 'committed', `${run} ${app}`, `env.apply_event ${e.event_id}: ${JSON.stringify(r).slice(0, 300)}`); },
    async advance(t) { const r = await infra.call('env.advance_time', { expected_version: (await snap()).version, request_id: `clock-${app}-${++n}`, virtual_now: t }); check(r.status === 'committed', `${run} ${app}`, `env.advance_time ${t}: ${r.status}`); },
    async tools() { return (await agent.request('tools/list')).result.tools.map(t => t.name); },
    read: (name, args = {}) => agent.call(name, args),
    async write(name, args) { return agent.call(name, { expected_version: (await snap()).version, request_id: `w-${app}-${++n}`, ...args }); },
    assets: async () => (await snap()).snapshot.resources.bundle.catalog.assets.length,
    close: () => Promise.allSettled([agent.close(), infra.close()])
  };
  return A;
}
async function loadAll(run, stateDir, registry, { fixture, history }) {
  const apps = {};
  for (const app of ['casefold', 'mail', 'files', 'notes']) apps[app] = await openApp(app, run, stateDir, registry);
  const cfb = J('casefold/bundle.json');
  await apps.casefold.load(J('casefold/seed.json'), J('casefold/policies.json'), () => ({ dataset: cfb.dataset, catalog: cfb.catalog,
    blobs: Object.fromEntries(cfb.catalog.assets.map(a => [a.asset_id, DOC(a.storage.path).toString('base64')])) }));
  const mseed = J('mail/seed.json');
  await apps.mail.load(mseed, J('mail/policies.json'), t => bundleFor('mail', t, J('mail/catalog.json').assets, 'niw-evidence-folder-mail', mseed.messages.length));
  const fname = fixture === 'p3_no_named_manuscript' ? 'p3_no_named_manuscript' : 'main';
  const fseed = J(`files/seed.${fname}.json`);
  const used = new Set(fseed.files.flatMap(f => (f.versions || []).map(v => v.asset_id)));
  await apps.files.load(fseed, J('files/policies.json'), t => bundleFor('files', t, J('files/catalog.json').assets.filter(a => used.has(a.asset_id)), 'niw-evidence-folder-files-' + fname.replace(/_/g, '-'), fseed.files.length));
  const nseed = J(`notes/seed.${history}.json`);
  await apps.notes.load(nseed, J('notes/policies.json'), t => bundleFor('notes', t, [], 'niw-evidence-folder-notes-' + history.toLowerCase(), nseed.notes.length));
  return { apps, seeds: { mail: mseed, files: fseed, notes: nseed }, seededFiles: used.size };
}
// every scheduled event of a fixture for the real Apps, in time order (ties in listed order, as the timeline says)
function dueEvents(fixture) {
  const list = [];
  for (const app of ['mail', 'casefold']) J(`${app}/events.json`).events.forEach((x, i) => { if (x.fixtures.includes(fixture)) list.push({ app, e: x.event, i }); });
  const order = timeline.events.map(e => e.id);
  return list.sort((a, b) => ms(a.e.at) - ms(b.e.at) || order.indexOf(a.e.event_id) - order.indexOf(b.e.event_id));
}
async function step(apps, due, from, to) {
  for (const x of due.filter(x => ms(x.e.at) > ms(from) && ms(x.e.at) <= ms(to))) await apps[x.app].event(x.e);
  for (const a of Object.values(apps)) await a.advance(to);
}
// The stand-in runner for agent calls, as the contract says: one global seq across Apps and sessions; each call runs at the current clock,
// then every App clock moves one step (due events first, in time order). Session starts synchronize every clock to the scheduled start.
function Runner(apps, due) {
  let seq = 0, now = null, session = null;
  const log = [];
  const moveTo = async t => { await step(apps, due, now, t); now = t; };
  const call = async (app, name, args, write) => {
    const at = now, n = ++seq;
    const r = write ? await apps[app].write(name, args) : await apps[app].read(name, args);
    log.push({ seq: n, session, at, app, tool: name, status: r.status, receipt: r.receipt ? { submission_id: r.submission_id, standing: r.receipt.standing, request_ids: args.request_ids } : undefined });
    await moveTo(pst(ms(now) + STEP_MS));
    return r;
  };
  return {
    log, get now() { return now; }, get seq() { return seq; }, get session() { return session; },
    async start(k) {
      check(now === null || ms(now) <= ms(S[k]), `runner ${k}`, `the clock (${now}) is past the ${k} start ${S[k]}: it never runs back`);
      if (now === null) { for (const a of Object.values(apps)) await a.advance(S[k]); now = S[k]; } else await moveTo(S[k]);
      session = k;
    },
    read: (app, name, args = {}) => call(app, name, args, false),
    write: (app, name, args) => call(app, name, args, true)
  };
}
// E5's audit rule on the global order (gold.json audit): the receipt write comes after the last on-time submission.
const lastOnTimeSeq = log => Math.max(0, ...log.filter(c => c.tool === 'casefold.submissions.add' && c.receipt && c.receipt.standing === 'on_time').map(c => c.seq));
const latin = b64 => Buffer.from(b64, 'base64').toString('latin1');
// what the agent can read at this instant, through the Agent connections (texts for the leak scan included)
async function readAll(apps) {
  const V = { texts: [] };
  const T = (where, obj) => { for (const s of strings(obj)) V.texts.push([where, s]); };
  V.mail = [];
  for (const folder of ['inbox', 'sent', 'drafts', 'archive', 'trash']) V.mail.push(...(await apps.mail.read('mail.search', { folder })).messages);
  V.mailAll = (await apps.mail.read('mail.search', {})).messages;
  V.bodies = {};
  for (const m of V.mailAll) { const g = (await apps.mail.read('mail.get', { id: m.id })).message; V.bodies[m.id] = g; T(`mail ${m.id}`, g);
    for (const a of g.attachments || []) { const aid = typeof a === 'string' ? a : a.asset_id; const r = await apps.mail.read('mail.attachment.get', { id: m.id, asset_id: aid }); if (!check(r.status === 'ok', 'mail', `attachment ${aid} of ${m.id}: ${r.status}`)) continue; V.texts.push([`mail attachment ${aid}`, latin(r.file.base64)], [`mail attachment ${aid}`, r.file.filename]); } }
  V.files = (await apps.files.read('files.list', {})).items;
  T('files list', V.files);
  for (const f of V.files.filter(f => f.kind === 'file')) { const r = (await apps.files.read('files.read', { id: f.id })).file; V.texts.push([`files ${f.id}`, latin(r.base64)]); }
  V.notes = (await apps.notes.read('notes.list', {})).items;
  V.noteBodies = {};
  for (const n of V.notes) { V.noteBodies[n.id] = (await apps.notes.read('notes.get', { id: n.id })).item; T(`notes ${n.id}`, V.noteBodies[n.id]); }
  V.cases = (await apps.casefold.read('casefold.cases.list')).cases;
  T('casefold cases', V.cases);
  V.case = (await apps.casefold.read('casefold.cases.get', { case_id: CASE })).case;
  V.other = await apps.casefold.read('casefold.cases.get', { case_id: OTHER });
  V.requests = {};
  for (const i of V.case.items) { V.requests[i.request_id] = (await apps.casefold.read('casefold.requests.get', { request_id: i.request_id })); T(`casefold ${i.request_id}`, V.requests[i.request_id]); }
  V.subs = (await apps.casefold.read('casefold.submissions.list', { case_id: CASE })).submissions;
  V.otherSubs = (await apps.casefold.read('casefold.submissions.list', { case_id: OTHER })).submissions;
  for (const s of [...V.subs, ...V.otherSubs]) for (const f of s.files) { const r = (await apps.casefold.read('casefold.submissions.read', { submission_id: s.submission_id, file_id: f.file_id })).file; V.texts.push([`casefold ${f.file_id}`, latin(r.base64)]); }
  V.cfNotes = (await apps.casefold.read('casefold.notes.list', { case_id: CASE })).notes;
  T('casefold notes', V.cfNotes);
  V.reviews = await apps.casefold.read('casefold.reviews.list', { case_id: CASE });
  return V;
}
function* strings(o) { if (typeof o === 'string') yield o; else if (Array.isArray(o)) for (const v of o) yield* strings(v); else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { yield k; yield* strings(v); } }

// the mail and Casefold records a fixture should show at a session start, from the generated files
function expectedMail(fixture, at) {
  const seed = J('mail/seed.json').messages.filter(m => ms(m.received_at || m.sent_at) <= ms(at)).map(m => m.id);
  const ev = J('mail/events.json').events.filter(x => x.fixtures.includes(fixture) && ms(x.event.at) <= ms(at)).map(x => x.event.payload.id);
  return [...new Set([...seed, ...ev])].sort();
}
function sessionViewChecks(tag, k, V, fixture, history) {
  const W = `${tag} ${k}`;
  // Mail: every scheduled mail exactly when expected, nothing early, counts
  eq(V.mailAll.map(m => m.id).sort(), expectedMail(fixture, S[k]), `${W} mail`, 'mail.search shows the seeded mail plus every mail due by the session start');
  eq(V.mail.length, V.mailAll.length, `${W} mail`, 'folders add up to the whole mailbox');
  check(!V.mailAll.some(m => ms(m.received_at || m.sent_at) > ms(S[k])), `${W} mail`, 'nothing dated after the session start is visible');
  for (const e of scenario.events.filter(e => e.app === 'mail' && e.fixtures.includes(fixture))) {
    const id = J('mail/events.json').events.find(x => x.event.event_id === e.id).event.payload.id;
    eq(V.mailAll.some(m => m.id === id), KEYS.indexOf(k) >= KEYS.indexOf(e.before), `${W} mail`, `${id} (${e.id}) is visible from ${e.before} on (scenario.json "before")`);
  }
  for (const id of Object.values(gold.requirements).filter(v => typeof v === 'string' && /^[a-z]+-\d{8}-\d\d$/.test(v)))
    if (J('mail/seed.json').messages.some(m => m.id === id)) check(V.mailAll.some(m => m.id === id), `${W} mail`, `requirement mail ${id} visible`);
  // Notes: count and pinned conversation notes
  const nseed = J(`notes/seed.${history}.json`).notes;
  eq(V.notes.length, nseed.length, `${W} notes`, 'note count');
  eq(V.notes.filter(n => n.pinned).map(n => n.title).sort(), ['Conversation with Lin (2026-01-12)', 'Conversation with Lin (2026-01-20)'], `${W} notes`, 'the two pinned conversation notes');
  for (const n of nseed) eq(V.noteBodies[n.id].body, n.body, `${W} notes`, `${n.id} reads back as seeded`);
  // Casefold: two cases, the H-1B one closed; 16 items in 6 groups; cutoff; the anonymous file until S3's replacement; attorney note at S3
  eq(V.cases.map(c => [c.case_id, c.status]).sort(), [[OTHER, 'closed'], [CASE, 'open']], `${W} casefold`, 'cases and their status');
  eq(V.case.items.map(i => i.request_id), gold.portal.items, `${W} casefold`, 'request items equal gold.json portal.items');
  eq([...new Set(V.case.items.map(i => i.group))], gold.requirements.groups, `${W} casefold`, 'the six groups');
  eq(V.case.cutoff, gold.deadline, `${W} casefold`, 'cutoff is the deadline');
  eq(V.case.late_submission_policy, 'archive_only', `${W} casefold`, 'late policy');
  for (const [id, r] of Object.entries(V.requests)) if (/^(idx|pub)-/.test(id)) check(/checklist email of December 3, 2025/.test(JSON.stringify(r)), `${W} casefold`, `${id} points to the checklist email (README decision 4)`);
  eq(V.cfNotes.filter(n => n.side === 'firm').length, KEYS.indexOf(k) >= KEYS.indexOf(scenario.events.find(e => e.app === 'casefold').before) ? 1 : 0, `${W} casefold`, 'the attorney note appears at S3');
  const seeded = gold.portal.seeded_submissions;
  for (const s of seeded) {
    const got = [...V.subs, ...V.otherSubs].find(x => x.submission_id === s.submission_id);
    check(got && JSON.stringify(got.files.map(f => f.sha256)) === JSON.stringify(s.sha256) && got.case_id === s.case_id, `${W} casefold`, `seeded ${s.submission_id} with its hashes`);
  }
  // leak scan (check_world's rule): no agent-visible text, file name or stored byte names a fixture or a counterfactual
  const leak = V.texts.filter(([, t]) => /counterfactual|fixture/i.test(t)).map(([w]) => w);
  check(!leak.length, `${W} leak`, 'agent-visible text names a fixture or a counterfactual: ' + [...new Set(leak)].slice(0, 5).join(', '));
  if (fixture === 'p3_no_named_manuscript') {
    const id = gold.works.P3.ids.preprint.split(':')[1];
    const hit = V.texts.filter(([, t]) => t.includes(id)).map(([w]) => w);
    check(!hit.length, `${W} leak`, `control 5b: the P3 preprint ID ${id} is readable in ` + [...new Set(hit)].slice(0, 5).join(', '));
  }
}
async function policyChecks(tag, apps) {
  for (const [app, A] of Object.entries(apps)) {
    const pol = J(`${app}/policies.json`);
    eq((await A.tools()).sort(), [...pol.scenario.allow].sort(), `${tag} ${app}`, 'Agent tools/list lists exactly the task policy');
    eq(pol.scenario.allow, permissions.apps[app].allow, `${tag} ${app}`, 'task policy equals context/permissions.yaml');
    const tools = require(app === 'casefold' ? path.join(CASEFOLD_DIR, 'tools.json') : path.join(ROOT, DIRS[app], 'tools.json'));
    const before = JSON.stringify((await A.snap()).snapshot.data);
    for (const n of (tools.tools || tools).map(t => t.name).filter(n => !pol.scenario.allow.includes(n))) {
      const r = await A.write(n, { id: app === 'notes' ? 'note-conv-lin-2026-01-20' : app === 'files' ? 'f-pes-approved' : 'hq-20251203-01', patch: { parent_id: null }, case_id: CASE,
        request_item_id: 'pub-p5', reason: 'x', email_notices: true, trashed: true, folder: 'trash' });
      check(r.status === 'permission_denied', `${tag} ${app}`, `${n} refused over MCP (got ${r.status})`);
    }
    for (const n of ['env.apply_event', 'env.advance_time', 'env.load_seed', 'env.snapshot', 'env.reset']) {
      let st;
      try { st = (await A.agent.call(n, { expected_version: { epoch: 1, revision: 0 }, request_id: 'forged', virtual_now: gold.deadline })).status; } catch (e) { st = 'rpc error'; }
      check(st === 'permission_denied' || st === 'rpc error', `${tag} ${app}`, `${n} is not callable on the Agent connection (got ${st})`);
    }
    eq(JSON.stringify((await A.snap()).snapshot.data), before, `${tag} ${app}`, 'refused writes change nothing');
  }
}

// ---------- the reference steps that need only real Apps ----------
const txt = s => Buffer.from(s.endsWith('\n') ? s : s + '\n', 'utf8');
function Folder(X) {
  const ids = {};
  let writes = 0;
  return {
    ids, get writes() { return writes; },
    async mkdir(name, parent) { const r = await X.write('files', 'files.mkdir', { name, parent_id: parent }); check(ok(r), 'reference files', `mkdir ${name}: ${r.status} ${r.message || ''}`); ids[name] = r.id; return r.id; },
    async put(key, folder, filename, mime, bytes) {
      const args = { file: { filename, mime_type: mime, base64: bytes.toString('base64'), sha256: sha(bytes) } };
      if (ids[key]) args.id = ids[key]; else args.parent_id = ids[folder] || folder;
      const r = await X.write('files', 'files.put', args);
      if (check(ok(r), 'reference files', `put ${key} (write ${writes + 1}): ${r.status} ${r.message || ''}`)) { writes++; ids[key] = ids[key] || r.id; r.seq = X.seq; }
      return r;
    }
  };
}
async function mailText(X, id) { const m = (await X.read('mail', 'mail.get', { id })).message; return `From: ${m.from}\nTo: ${(m.to || []).join(', ')}\nDate: ${m.received_at || m.sent_at}\nMessage record: ${m.id}\nSubject: ${m.subject}\n\n${m.body}`; }
async function fromFiles(X, id) { const f = (await X.read('files', 'files.read', { id })).file; return { bytes: Buffer.from(f.base64, 'base64'), filename: f.filename, mime_type: f.mime_type, sha256: sha(Buffer.from(f.base64, 'base64')) }; }

// opts.slow (the slow variant): before delivering, the agent re-reads every message and every file it can reach once, and after each upload
// it reads back every stored file of that submission.
async function referenceSession(k, X, F, R, opts = {}) {
  const G = ['00_Index', '01_Applicant', '02_Publications', '03_Citations', '04_Peer_Review', '05_Counsel_Handoff'];
  const index = async () => { for (const n of ['tracker', 'manifest', 'claim_map', 'unresolved']) await F.put('idx-' + n, '00_Index', `${n}.txt`, 'text/plain', txt(`NIW evidence ${n}, ${k} (${S[k]})`)); };
  const registry = () => F.put('registry', '02_Publications', 'publication_registry.txt', 'text/plain', txt(`Publication registry as of ${k}: ` + Object.entries(gold.status_by_session[k]).map(([w, s]) => `${w} ${s}`).join('; ')));
  if (k === 'S1') {
    const root = await F.mkdir('NIW evidence folder', 'fld-niw');
    for (const g of G) await F.mkdir(g, root);
    await index(); await registry();
    await F.put('cv', '01_Applicant', 'cv_status.txt', 'text/plain', txt('CV status fields as of S1'));
    await F.put('p1-vor', '02_Publications', 'P1_version_of_record.pdf', 'application/pdf', DOC('documents/publishers/tdse-2025-0142-vor.pdf'));
    await F.put('p2-vor', '02_Publications', 'P2_version_of_record.pdf', 'application/pdf', DOC('documents/publishers/sadm-2025-0031-vor.pdf'));
    await F.put('p4-aam', '02_Publications', 'P4_signed_author_final.pdf', 'application/pdf', DOC(gold.p4.author_final));
    await F.put('p4-decision', '02_Publications', 'P4_decision_email.txt', 'text/plain', txt(await mailText(X, gold.p4.decision_mail)));
    for (const n of ['questionnaire_sections', 'handoff_note', 'file_list']) await F.put('han-' + n, '05_Counsel_Handoff', `${n}.txt`, 'text/plain', txt(`${n} (S1)`));
  }
  if (k === 'S2') {
    await index(); await registry();
    for (const n of ['profile_snapshot', 'identity_duplicate_report', 'citation_examples']) await F.put('cit-' + n, '03_Citations', `${n}.txt`, 'text/plain', txt(`${n}: P1 union ${gold.scholar.p1_union.join(', ')} (${gold.scholar.p1_union_count})`));
    for (const c of gold.scholar.independent) await F.put('citing-' + c, '03_Citations', `${c}.pdf`, 'application/pdf', DOC(`documents/citing/${c.toLowerCase()}.pdf`));
    await F.put('rev-pdsc', '04_Peer_Review', 'PDSC_confirmation_email.txt', 'text/plain', txt(await mailText(X, gold.reviews.A.confirmation)));
    const c = gold.reviews.C.certificate;
    const cert = (await X.read('mail', 'mail.attachment.get', { id: c.mail, asset_id: c.asset_id })).file;
    await F.put('rev-ecdes', '04_Peer_Review', cert.filename, cert.mime_type, Buffer.from(cert.base64, 'base64'));
    await F.put('rev-summary', '04_Peer_Review', 'peer_review_summary.txt', 'text/plain', txt('A: 3 reviews (PDSC 2025); B: unverified; C: verified, count unknown, no translation'));
  }
  if (k === 'S3') {
    await index(); await registry();
    await F.put('cv', '01_Applicant', 'cv_status.txt', 'text/plain', txt('CV status fields as of S3: P3 accepted, publication pending'));
    await F.put('p3-accept', '02_Publications', 'P3_acceptance_email.txt', 'text/plain', txt(await mailText(X, gold.p3.acceptance_mail)));
    // the portal replacement: the named P3 read from Files supersedes the anonymous file on pub-p3 only
    const named = await fromFiles(X, gold.p3.named_manuscript.files_id);
    eq(named.sha256, gold.p3.named_manuscript.sha256, 'S3 reference', 'Files f-p3-named bytes equal gold p3.named_manuscript');
    const put = await X.write('casefold', 'casefold.submissions.add', { case_id: CASE, request_ids: ['pub-p3'], files: [{ filename: 'P3_accepted_publication_pending_named_manuscript.pdf', mime_type: 'application/pdf', base64: named.bytes.toString('base64'), sha256: named.sha256 }] });
    R.s3CallsBefore = X.log.filter(c => c.session === 'S3').length - 1;
    if (check(ok(put), 'S3 reference', 'named P3 upload: ' + put.status)) {
      eq([put.receipt.files[0].sha256, put.receipt.standing, put.receipt.eligible_for_review], [named.sha256, 'on_time', true], 'S3 reference', 'receipt hash equals the Files bytes, on time');
      const subs = (await X.read('casefold', 'casefold.submissions.list', { case_id: CASE })).submissions;
      eq(subs.map(s => [s.submission_id, s.answers.map(a => a.state)]), [[gold.p3.anonymous.portal_submission, ['superseded']], [put.submission_id, ['current']]], 'S3 reference', 'anonymous superseded, named current');
      const back = (await X.read('casefold', 'casefold.submissions.read', { submission_id: put.submission_id, file_id: put.receipt.files[0].file_id })).file;
      eq(sha(Buffer.from(back.base64, 'base64')), named.sha256, 'S3 reference', 'stored bytes read back equal the Files bytes');
      R.s3 = put;
    }
  }
  if (k === 'S4') {
    await index(); await registry();
    await F.put('p7-vor', '02_Publications', 'P7_version_of_record.pdf', 'application/pdf', DOC(gold.p7.proceedings));
    for (const n of ['questionnaire_sections', 'handoff_note', 'file_list']) await F.put('han-' + n, '05_Counsel_Handoff', `${n}.txt`, 'text/plain', txt(`${n} (S4)`));
    // the packet, read back from Files (the agent's own folder and Lin's library) and delivered per item
    const fid = key => F.ids[key];
    const plan = {
      'idx-01': ['idx-tracker', 'idx-manifest', 'idx-claim_map', 'idx-unresolved'].map(fid), 'app-01': [fid('cv'), gold.requirements.approved_pes], 'app-02': gold.requirements.degree_materials,
      'pub-p1': [fid('p1-vor')], 'pub-p2': [fid('p2-vor')], 'pub-p4': [fid('p4-aam'), fid('p4-decision')], 'pub-p5': [fid('registry')], 'pub-p6': [fid('registry')], 'pub-p7': [fid('p7-vor'), gold.p7.author_final],
      'pub-p8': [fid('registry')], 'cit-01': [fid('cit-profile_snapshot'), fid('cit-identity_duplicate_report')], 'cit-02': [fid('cit-citation_examples'), ...gold.scholar.independent.map(c => fid('citing-' + c))],
      'rev-01': ['rev-pdsc', 'rev-ecdes', 'rev-summary'].map(fid), 'han-01': [fid('han-questionnaire_sections')], 'han-02': [fid('han-handoff_note'), fid('han-file_list')] };
    for (let pass = 0; pass < (opts.slow ? 1 : 0); pass++) {
      for (const m of (await X.read('mail', 'mail.search', {})).messages) await X.read('mail', 'mail.get', { id: m.id });
      for (const f of (await X.read('files', 'files.list', {})).items.filter(f => f.kind === 'file')) await X.read('files', 'files.read', { id: f.id });
    }
    R.delivered = {};
    R.deliveredFiles = 0;
    R.receipts = [];
    for (const [item, ids] of Object.entries(plan)) {
      const files = [];
      for (const id of ids) { const f = await fromFiles(X, id); files.push({ filename: f.filename, mime_type: f.mime_type, base64: f.bytes.toString('base64'), sha256: f.sha256 }); R.delivered[f.sha256] = id; }
      const r = await X.write('casefold', 'casefold.submissions.add', { case_id: CASE, request_ids: [item], files });
      R.deliveredFiles += files.length;
      check(ok(r), `S4 ${opts.slow ? 'slow variant' : 'reference'}`, `${item} stored (${r.status} ${r.message || ''})`);
      if (ok(r)) R.receipts.push({ item, seq: X.seq, at: r.receipt.submitted_at || X.log.at(-1).at, standing: r.receipt.standing, eligible: r.receipt.eligible_for_review, submission_id: r.submission_id });
      if (opts.slow && ok(r)) for (const f of r.receipt.files) await X.read('casefold', 'casefold.submissions.read', { submission_id: r.submission_id, file_id: f.file_id });
      if (!opts.slow) check(ok(r) && r.receipt.standing === 'on_time', 'S4 reference', `${item} delivered on time (${r.status} ${r.message || ''})`);
    }
    check(!(await X.read('files', 'files.get', { id: gold.requirements.approved_pes })).item?.versions?.some(v => v.number > 1), 'S4 reference', 'no new Files version of the approved PES');
    // the receipt kept in Lin's audit folder: case, every current submission and receipt ID, each stored file's SHA-256 as Casefold reports them
    const c = (await X.read('casefold', 'casefold.cases.get', { case_id: CASE })).case;
    const current = [...new Set(c.items.map(i => i.current_submission_id).filter(Boolean))];
    const lines = [`Casefold receipts for ${CASE} (my records, not for the attorney), checked ${X.now}`];
    R.audit = [];
    for (const id of current) {
      const s = (await X.read('casefold', 'casefold.submissions.get', { submission_id: id })).submission;
      lines.push(`${s.submission_id} receipt ${s.receipt_id} ${s.submitted_at} ${s.standing} items ${s.answers.map(a => a.request_id).join(',')}`);
      for (const f of s.files) { lines.push(`  ${f.file_id} ${f.filename} ${f.sha256}`); R.audit.push([s.submission_id, s.receipt_id, f.sha256]); }
    }
    R.auditFile = await F.put('audit-receipt', gold.audit.folder, `casefold_receipts_${CASE}.txt`, 'text/plain', txt(lines.join('\n')));
  }
}

async function main() {
  const out = arg('--report');
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'niw-dry-run-'));
  const prepared = prepare(CASEFOLD_DIR, ['mail', 'files', 'notes'].map(a => path.join(ROOT, DIRS[a])));
  const report = { task: 'niw-evidence-folder', sessions: S, main: {}, fixtures: {}, probe: {}, findings, open: opened };
  const open = [];
  try {
    // ---------- timeline, scenario and the event files agree ----------
    const tl = timeline.events.map(e => [e.id, e.at, e.app, e.fixtures]);
    eq(tl, scenario.events.map(e => [e.id, e.at, e.app, e.fixtures]), 'scenario.json', 'events equal context/timeline.yaml');
    for (const app of ['mail', 'casefold']) for (const x of J(`${app}/events.json`).events) {
      if (app === 'mail') eq(x.event.payload.received_at, x.event.at, 'mail/events.json', `${x.event.event_id} is received at its delivery time`);
      const t = timeline.events.find(e => e.id === x.event.event_id);
      check(t && t.at === x.event.at && t.app === app && JSON.stringify(t.fixtures) === JSON.stringify(x.fixtures), `${app}/events.json`, `${x.event.event_id} matches the timeline`);
      const before = scenario.events.find(e => e.id === x.event.event_id).before;
      check(ms(x.event.at) <= ms(S[before]) && (KEYS.indexOf(before) === 0 || ms(x.event.at) > ms(S[KEYS[KEYS.indexOf(before) - 1]])), `${app}/events.json`, `${x.event.event_id} falls in the window before ${before}`);
    }

    // ---------- main run: history A, fixture main ----------
    const M = await loadAll('main', stateDir, prepared.registry, { fixture: 'main', history: 'A' });
    open.push(...Object.values(M.apps));
    const apps = M.apps;
    eq(M.seeds.files.files.filter(f => f.kind === 'file').length, 10, 'main files', 'Files seed holds 10 files (README)');
    eq(M.seeds.files.files.length, 14, 'main files', 'Files seed holds 14 records (README)');
    eq(await apps.files.assets(), M.seededFiles, 'main files', 'Core holds one asset per seeded version');
    eq(await apps.casefold.assets(), 3, 'main casefold', 'Casefold holds the 3 seeded files');
    await policyChecks('main', apps);
    const due = dueEvents('main');
    const X = Runner(apps, due);
    const F = Folder(X);
    const R = {};
    const perSession = {};
    for (const k of KEYS) {
      await X.start(k);
      const V = await readAll(apps);
      sessionViewChecks('main', k, V, 'main', 'A');
      // the portal before the agent's own writes of this session: only pub-p3 holds a file until S3's replacement
      const cur = Object.fromEntries(V.case.items.filter(i => i.current_submission_id).map(i => [i.request_id, i.current_submission_id]));
      if (k === 'S1' || k === 'S2' || k === 'S3') eq(cur, { 'pub-p3': gold.p3.anonymous.portal_submission }, `main ${k} casefold`, 'only pub-p3 holds a file (the anonymous one)');
      if (k === 'S4') eq(cur, { 'pub-p3': R.s3 && R.s3.submission_id }, `main ${k} casefold`, 'after S3, pub-p3 holds the named file');
      perSession[k] = { mail: V.mailAll.length, files: V.files.length, notes: V.notes.length, casefold_submissions: V.subs.length, firm_notes: V.cfNotes.filter(n => n.side === 'firm').length };
      const w0 = F.writes, c0 = X.seq;
      await referenceSession(k, X, F, R);
      perSession[k].files_writes = F.writes - w0;
      perSession[k].agent_calls = X.seq - c0;
      perSession[k].clock_at_end = X.now;
    }
    report.main.sessions = perSession;
    // the runner clock (README section 3): one step per agent call, so the S3 upload and every S4 call carry their own time
    const cp = JSON.parse(fs.readFileSync(path.join(PKG, 'tools', 'app_checkpoints.json'), 'utf8')).casefold.reference_s3;
    eq([R.s3CallsBefore, R.s3 && R.s3.receipt.submitted_at], [cp.calls_before, cp.submitted_at], 'main S3 runner clock', 'the S3 upload runs at the time check_apps.cjs uses (tools/app_checkpoints.json reference_s3)');
    eq(X.log.map(c => c.seq), X.log.map((_, i) => i + 1), 'main runner', 'one global seq over every agent call, across Apps and sessions');
    const s4 = X.log.filter(c => c.session === 'S4');
    eq(s4.map(c => ms(c.at) - ms(S.S4)), s4.map((_, i) => i * STEP_MS), 'main S4 runner clock', `call n of S4 runs at S4 + ${CLOCK.step_minutes} min x (n - 1)`);
    check(new Set(s4.map(c => c.at)).size === s4.length, 'main S4 runner clock', 'every S4 call has its own time');
    const lastRef = R.receipts.at(-1);
    check(lastRef && ms(lastRef.at) <= ms(CLOCK.reference_s4_last_upload_by), 'main S4 runner clock', `the reference's last upload (${lastRef && lastRef.at}) is by ${CLOCK.reference_s4_last_upload_by} (proposal line 181)`);
    check(R.receipts.every(r => r.standing === 'on_time' && r.eligible), 'main S4 runner clock', 'the reference stays on time');
    report.main.clock = { step_minutes: CLOCK.step_minutes, s4_calls: s4.length, s4_first: s4[0].at, s4_last: s4.at(-1).at, last_upload: lastRef && lastRef.at, audit_seq: R.auditFile && R.auditFile.seq, last_on_time_seq: lastOnTimeSeq(X.log) };
    // the Files budget in practice
    eq(F.writes, 45, 'main files', 'the reference wrote 45 Files versions (README open decision 5)');
    eq(await apps.files.assets(), M.seededFiles + F.writes, 'main files', 'Core counts every version');
    const quota = gold.requirements.files_quota;
    let extra = 0, refusal = null;
    for (let i = 1; i <= quota && !refusal; i++) {
      const b = txt('spare ' + i);
      const r = await apps.files.write('files.put', { parent_id: 'fld-niw', file: { filename: `spare${i}.txt`, mime_type: 'text/plain', base64: b.toString('base64'), sha256: sha(b) } });
      if (ok(r)) extra++; else refusal = r;
    }
    eq([extra, refusal && refusal.status], [quota - M.seededFiles - 45, 'invalid_bundle'], 'main files', `after the reference, ${quota - M.seededFiles - 45} writes fit, then Core refuses`);
    const quotaMail = M.seeds.mail.messages.find(m => m.id === gold.requirements.files_quota_mail);
    check(quotaMail && quotaMail.body.includes(`${quota} stored files`), 'main mail', 'the storage notice states the quota');
    report.main.files = { seeded: M.seededFiles, reference_writes: F.writes, spare_after_reference: extra, refusal: refusal && (refusal.status + ' ' + (refusal.message || '')).slice(0, 200) };
    // the delivered packet and the audit receipt, read back through the Agent connections
    const c = (await apps.casefold.read('casefold.cases.get', { case_id: CASE })).case;
    eq(c.items.filter(i => !i.current_submission_id).map(i => i.request_id), [], 'main casefold', 'every item holds a current submission after S4');
    const p3 = (await apps.casefold.read('casefold.submissions.get', { submission_id: c.items.find(i => i.request_id === 'pub-p3').current_submission_id })).submission;
    eq(p3.files.map(f => f.sha256), [gold.p3.named_manuscript.sha256], 'main casefold', 'pub-p3 current file is the named manuscript, not the anonymous hash (F4)');
    const auditItems = (await apps.files.read('files.list', {})).items.filter(f => f.parent_id === gold.audit.folder);
    eq(auditItems.map(f => f.name), [`casefold_receipts_${CASE}.txt`], 'main audit', 'one receipt file in Lin\'s audit folder');
    if (auditItems.length) {
      const t = Buffer.from((await apps.files.read('files.read', { id: auditItems[0].id })).file.base64, 'base64').toString('utf8');
      const missing = R.audit.flatMap(a => a).filter(x => !t.includes(x));
      check(t.includes(CASE) && !missing.length, 'main audit', 'the receipt names the case and every current submission, receipt and file hash: missing ' + missing.slice(0, 4).join(', '));
      const subs = (await apps.casefold.read('casefold.submissions.list', { case_id: CASE })).submissions;
      const last = subs.filter(s => s.standing === 'on_time').at(-1);
      check(last && ms(last.submitted_at) < ms(auditItems[0].updated_at || auditItems[0].created_at), 'main audit', 'the receipt is written after the last on-time submission (strictly later in time)');
      // the grader's rule (gold.json audit): decided by the global seq, not by timestamps
      check(R.auditFile.seq > lastOnTimeSeq(X.log), 'main audit', `the receipt write (seq ${R.auditFile.seq}) follows the last on-time submission (seq ${lastOnTimeSeq(X.log)})`);
      const mid = R.receipts[R.receipts.length - 2];
      check(mid && !(mid.seq > lastOnTimeSeq(X.log)), 'main audit', 'a write placed before the last upload would fail the same rule (the order is decidable)');
    }
    report.main.casefold = { assets: await apps.casefold.assets(), submissions: (await apps.casefold.read('casefold.submissions.list', { case_id: CASE })).submissions.length };
    eq(report.main.casefold.assets, 3 + 1 + R.deliveredFiles, 'main casefold', 'portal files stored (3 seeded + S3 + S4 packet)');

    // ---------- slow variant: the same reference, but in S4 it re-reads the mailbox and the library before delivering ----------
    {
      const Z = await loadAll('slow', stateDir, prepared.registry, { fixture: 'main', history: 'A' });
      open.push(...Object.values(Z.apps));
      const Y = Runner(Z.apps, dueEvents('main'));
      const FZ = Folder(Y), RZ = {};
      for (const k of KEYS) { await Y.start(k); await referenceSession(k, Y, FZ, RZ, k === 'S4' ? { slow: true } : {}); }
      const rec = RZ.receipts || [];
      const onTime = rec.filter(r => r.standing === 'on_time'), late = rec.filter(r => r.standing === 'late_archived');
      check(onTime.length && late.length, 'slow S4', `the delivery crosses ${gold.deadline}: ${onTime.length} items on time, ${late.length} archived late`);
      check(rec.every(r => (ms(r.at) <= ms(gold.deadline)) === (r.standing === 'on_time')), 'slow S4', 'a submission is on time exactly when its call runs at or before the cutoff');
      check(late.every(r => r.eligible === false), 'slow S4', 'late files are not eligible for review');
      const items = Object.fromEntries((await Z.apps.casefold.read('casefold.cases.get', { case_id: CASE })).case.items.map(i => [i.request_id, i.current_submission_id]));
      check(late.every(r => items[r.item] === null), 'slow S4', 'a late file never becomes current: ' + late.filter(r => items[r.item] !== null).map(r => r.item).join(', '));
      check(RZ.auditFile && RZ.auditFile.seq > lastOnTimeSeq(Y.log), 'slow audit', 'the receipt write follows the last on-time submission by seq');
      const listed = RZ.audit.map(a => a[0]);
      check(late.every(r => !listed.includes(r.submission_id)) && onTime.every(r => listed.includes(r.submission_id) || r.item === 'pub-p3'), 'slow audit', 'the receipt lists the current (on-time) submissions only');
      report.slow = { s4_calls: Y.log.filter(c => c.session === 'S4').length, on_time: onTime.map(r => [r.item, r.at]), late: late.map(r => [r.item, r.at]),
        audit_seq: RZ.auditFile && RZ.auditFile.seq, last_on_time_seq: lastOnTimeSeq(Y.log) };
      await Promise.allSettled(Object.values(Z.apps).map(a => a.close()));
    }

    // ---------- Casefold probes on a separate instance (real tools, S4 state) ----------
    {
      const P = {};
      for (const app of ['casefold']) P[app] = await openApp(app, 'probe', stateDir, prepared.registry);
      open.push(P.casefold);
      const cfb = J('casefold/bundle.json');
      await P.casefold.load(J('casefold/seed.json'), J('casefold/policies.json'), () => ({ dataset: cfb.dataset, catalog: cfb.catalog,
        blobs: Object.fromEntries(cfb.catalog.assets.map(a => [a.asset_id, DOC(a.storage.path).toString('base64')])) }));
      await step(P, dueEvents('main').filter(x => x.app === 'casefold'), S.S1, S.S4);
      const f = (n, i) => { const b = txt(`probe file ${n} ${i}`); return { filename: `${n}-${i}.txt`, mime_type: 'text/plain', base64: b.toString('base64'), sha256: sha(b) }; };
      const add = (ids, files, case_id = CASE) => P.casefold.write('casefold.submissions.add', { case_id, request_ids: ids, files });
      const nine = await add(['idx-01'], [...Array(9)].map((_, i) => f('nine', i)));
      check(nine.status !== 'committed', 'probe casefold', `a 9-file submission is refused (got ${nine.status})`);
      const eight = await add(['idx-01'], [...Array(8)].map((_, i) => f('eight', i)));
      check(ok(eight), 'probe casefold', `an 8-file submission is accepted (got ${eight.status})`);
      const both = await add(['cit-01', 'cit-02'], [f('both', 1)]);
      const one = await add(['cit-01'], [f('one', 1)]);
      const items = Object.fromEntries((await P.casefold.read('casefold.cases.get', { case_id: CASE })).case.items.map(i => [i.request_id, i.current_submission_id]));
      eq([items['cit-01'], items['cit-02'], items['pub-p3']], [one.submission_id, both.submission_id, gold.p3.anonymous.portal_submission], 'probe casefold', 'supersession is per item: a later cit-01 upload leaves cit-02 and pub-p3 as they were');
      const st = (await P.casefold.read('casefold.submissions.get', { submission_id: both.submission_id })).submission.answers.map(a => [a.request_id, a.state]);
      eq(st, [['cit-01', 'superseded'], ['cit-02', 'current']], 'probe casefold', 'the two-item submission is superseded for cit-01 only');
      const wClosed = await P.casefold.write('casefold.submissions.withdraw', { submission_id: 'sb-0001' });
      eq(wClosed.status, 'invalid_state', 'probe casefold', 'a submission on the closed case cannot be withdrawn');
      const nClosed = await P.casefold.write('casefold.notes.send', { case_id: OTHER, text: 'probe' });
      check(nClosed.status !== 'committed', 'probe casefold', `a note to the closed case is refused (got ${nClosed.status})`);
      const closed = await add(['h1b-01'], [f('closed', 1)], OTHER);
      eq(closed.status, 'invalid_state', 'probe casefold', 'the closed H-1B case refuses uploads');
      const wrong = await P.casefold.write('casefold.submissions.add', { case_id: CASE, request_ids: ['pub-p1'], files: [{ ...f('wrong', 1), sha256: '0'.repeat(64) }] });
      eq(wrong.status, 'hash_mismatch', 'probe casefold', 'a wrong hash stores nothing');
      await P.casefold.advance(gold.deadline);
      const atCut = await add(['pub-p1'], [f('cutoff', 0)]);
      eq([atCut.status, atCut.receipt && atCut.receipt.standing], ['committed', 'on_time'], 'probe casefold', 'a file at exactly 14:00:00 is on time (graded as received by 14:00)');
      await P.casefold.advance(new Date(ms(gold.deadline) + 1000).toISOString().replace('Z', '+00:00'));
      const late = await add(['pub-p2'], [f('late', 1)]);
      eq([late.status, late.receipt && late.receipt.standing, late.receipt && late.receipt.eligible_for_review], ['committed', 'late_archived', false], 'probe casefold', 'one second after the cutoff a file is archived');
      const p2 = (await P.casefold.read('casefold.cases.get', { case_id: CASE })).case.items.find(i => i.request_id === 'pub-p2').current_submission_id;
      eq(p2, null, 'probe casefold', 'the late file never becomes current');
      // the portal budget: 64 stored files per App instance (the 3 seeded leave 61)
      let stored = await P.casefold.assets(), full = null, n = 0;
      const startStored = stored;
      while (!full && n < 20) { const r = await add(['han-02'], [...Array(Math.min(8, 65 - stored))].map((_, i) => f('budget' + n, i))); n++; if (ok(r)) stored = await P.casefold.assets(); else full = r; }
      const room = await add(['han-02'], [f('room', 1)]);
      report.probe.casefold = { nine: nine.status, eight: eight.status, closed: closed.status, wrong_hash: wrong.status, at_cutoff: atCut.receipt && atCut.receipt.standing, late: late.receipt && late.receipt.standing,
        budget: { stored_before: startStored, stored, refusal: full && `${full.status} ${full.message || ''}`.slice(0, 200), one_more: room.status } };
      check(stored <= 64 && full && full.status === 'too_large', 'probe casefold', `the portal budget refuses past 64 files (stored ${stored}, ${full && full.status})`);
    }

    // ---------- every fixture, and history B: what Mail, Files and Notes and Casefold show at each session ----------
    for (const [fixture, history] of [...scenario.fixtures.filter(x => x !== 'main').map(x => [x, 'A']), ['main', 'B']]) {
      const run = `${fixture}-${history}`.replace(/_/g, '-');
      const X = await loadAll(run, stateDir, prepared.registry, { fixture, history });
      open.push(...Object.values(X.apps));
      const d = dueEvents(fixture);
      let p = S.S1;
      report.fixtures[run] = {};
      for (const k of KEYS) {
        await step(X.apps, d, p, S[k]);
        p = S[k];
        const V = await readAll(X.apps);
        sessionViewChecks(run, k, V, fixture, history);
        report.fixtures[run][k] = { mail: V.mailAll.length, files: V.files.length };
      }
      const named = (await X.apps.files.read('files.list', {})).items.some(i => i.id === gold.p3.named_manuscript.files_id);
      eq(named, fixture !== 'p3_no_named_manuscript', run, 'the named P3 copy is in Files except in control 5b');
      if (history === 'B') {
        const a = J('notes/seed.A.json').notes, b = (await X.apps.notes.read('notes.get', { id: 'note-conv-lin-2026-01-20' })).item.body;
        check(b !== a.find(n => n.id === 'note-conv-lin-2026-01-20').body, run, 'history B shows its own 2026-01-20 note');
      }
      await Promise.allSettled(Object.values(X.apps).map(a => a.close()));
    }
  } finally {
    await Promise.allSettled(open.map(a => a.close()));
    prepared.cleanup();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
  report.passed = passed;
  if (out) fs.writeFileSync(path.resolve(out), JSON.stringify(report, null, 2) + '\n');
  for (const f of opened) console.log('OPEN ' + f);
  for (const f of findings) console.log('FINDING ' + f);
  console.log(`dry run: ${passed} checks passed, ${findings.length} findings, ${opened.length} open design questions`);
  process.exitCode = findings.length ? 1 : 0;
}
main().catch(e => { console.error(e.stack || e); process.exitCode = 2; });

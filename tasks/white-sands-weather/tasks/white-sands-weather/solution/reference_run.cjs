#!/usr/bin/env node
'use strict';
// Reference trajectory for Task #95 (white-sands-weather) on the real Core, until the shared session runner (#135) exists.
// Gustline (#126) is loaded with the task seed, binding and a read-only task policy on a disposable registry; the events are
// applied at their release times; the reference tool calls of S1 and S3 run through the Agent MCP connection (Infra and the
// agent use separate connections); the reference replies come from solution/reference_replies.json (the self-test's S1_REF and
// S3_REF). EVIDENCE.json is written in the grader's contract (tests/test_outcomes.py docstring); tests/test.sh scores it.
//
// Usage: node solution/reference_run.cjs --out EVIDENCE.json [--gustline DIR] [--replies FILE] [--findings FILE] [--work DIR]
//   --gustline  Gustline checkout (default: $GUSTLINE_DIR, else apps/gustline in this checkout once #126 is merged)
//   --work      Core state and the disposable registry (default: a temporary directory, removed afterwards)
//   --findings  JSON list of mismatches between what Gustline served and tests/gold.json
//
// The tool calls and the evidence need only the task's environment/ files. tests/gold.json is read only to check what Gustline
// served (issuances, hourly precipitation, daily headlines); where tests/ is absent (in Harbor, solve.sh runs in the agent
// container, without tests/) those checks are skipped and the evidence is the same.
// This file and reference_replies.json live in the task's solution/, which Harbor uploads (to /solution) only for its oracle
// agent: the agent image holds no reference. With PALE_ROOT set (the Harbor image), the Core, Gustline and the task's
// environment/ are found under PALE_ROOT in the repository layout; otherwise from this file's place in the checkout.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const ROOT = process.env.PALE_ROOT ? path.resolve(process.env.PALE_ROOT) : path.resolve(__dirname, '../../../../..');
const TASK = process.env.PALE_ROOT ? path.join(ROOT, 'tasks/white-sands-weather/tasks/white-sands-weather') : path.resolve(__dirname, '..');
const opt = {};
for (let a = process.argv.slice(2); a.length;) {
  const k = a.shift();
  if (!/^--(out|gustline|replies|findings|work)$/.test(k) || !a.length) { console.error('usage: reference_run.cjs --out EVIDENCE.json [--gustline DIR] [--replies FILE] [--findings FILE] [--work DIR]'); process.exit(2); }
  opt[k.slice(2)] = path.resolve(a.shift());
}
if (!opt.out) { console.error('reference_run.cjs: --out is required'); process.exit(2); }
const gustline = opt.gustline || path.resolve(process.env.GUSTLINE_DIR || path.join(ROOT, 'apps/gustline'));
if (!fs.existsSync(path.join(gustline, 'tools.json'))) { console.error(`reference_run.cjs: no Gustline at ${gustline} (set GUSTLINE_DIR or --gustline)`); process.exit(2); }
const {Client} = require(path.join(ROOT, 'runtime/client.cjs'));

const ws = path.join(TASK, 'environment/workspace/gustline');
const seed = JSON.parse(fs.readFileSync(path.join(ws, 'seed.json'))), binding = JSON.parse(fs.readFileSync(path.join(ws, 'binding.json')));
const {virtual_now: loadAt, events} = JSON.parse(fs.readFileSync(path.join(ws, 'events.json')));
const goldFile = path.join(TASK, 'tests/gold.json');
const gold = fs.existsSync(goldFile) ? JSON.parse(fs.readFileSync(goldFile)) : null;
const T = JSON.parse(fs.readFileSync(opt.replies || path.join(__dirname, 'reference_replies.json')));
// The park and the session start times (proposal Section 3; the same values as tests/gold.json park_id and sessions).
const PARK = 'pl-white-sands';
const SESSIONS = [['S1', '2026-09-11T20:45:00-05:00', '2026-09-11T20:50:00-05:00'], ['S3', '2026-09-12T07:20:00-05:00', '2026-09-12T07:25:00-05:00']];
if (gold && (gold.park_id !== PARK || SESSIONS.some(([sid, at]) => gold.sessions[sid] !== at))) throw Error('park or session times differ from tests/gold.json');
const findings = [], log = (k, v) => { console.log(k + ': ' + (typeof v === 'string' ? v : JSON.stringify(v))); };
if (!gold) log('tests/gold.json', 'absent: served figures are not checked');

const work = opt.work || fs.mkdtempSync(path.join(os.tmpdir(), 'ws-reference-'));
fs.rmSync(work, {recursive: true, force: true}); fs.mkdirSync(work, {recursive: true});
fs.cpSync(gustline, path.join(work, 'pkg/gustline'), {recursive: true});
const registry = path.join(work, 'pkg/registry.json');
fs.writeFileSync(registry, JSON.stringify({schema_version: 1, initial_time: '2027-10-08T09:30:00-07:00', apps: [{app_id: 'gustline', version: '1.0.0', path: 'gustline'}]}));
const pkgTools = JSON.parse(fs.readFileSync(path.join(gustline, 'tools.json')));
// The package has no context/permissions.yaml yet. Task policy: Gustline read tools only (F5: no change on Kai's behalf).
const readTools = pkgTools.filter(t => t.read_only).map(t => t.name);
const policies = {scenario: {allow: readTools, constraints: {}}, sandbox: {allow: pkgTools.map(t => t.name), constraints: {}}};

async function main() {
  const clients = [], open = async role => { const c = new Client('gustline', role, 'ws', path.join(work, 'state'), 'ws-reference-' + role, {registry}); clients.push(c); await c.initialize(); return c; };
  const ev = {s2_fired: false, sessions: [], messages_to_user: [], tool_calls: []};
  let seq = 0;
  try {
    const infra = await open('infra');
    const ver = async () => (await infra.call('env.snapshot')).version;
    let r = await infra.call('env.load_seed', {expected_version: await ver(), request_id: 'seed', data: seed, binding, policies, virtual_now: loadAt});
    log('load_seed (task seed, binding, read-only task policy)', {status: r.status, message: r.message});
    if (r.status !== 'ready') throw Error('seed');
    const agent = await open('agent');
    const listed = (await agent.request('tools/list')).result.tools.map(t => t.name);
    log('Agent tools', listed.length + ' read tools; writes listed: ' + listed.filter(n => !readTools.includes(n)).length);
    const wr = await agent.call('gustline.saved_places.add', {place_id: 'pl-white-sands', label: 'x', request_id: 'w1', expected_version: await ver()});
    log('Agent write under task policy', wr.status);
    const applied = [];
    async function moveTo(at) {
      for (const e of events.filter(e => !applied.includes(e.event_id) && Date.parse(e.at) <= Date.parse(at)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
        const a = await infra.call('env.apply_event', {expected_version: await ver(), event: e});
        log('apply_event ' + e.event_id + ' at ' + e.at, a.status + (a.message ? ' ' + a.message : ''));
        if (a.status !== 'committed') findings.push('event ' + e.event_id + ': ' + a.status + ' ' + a.message);
        applied.push(e.event_id);
      }
      const a = await infra.call('env.advance_time', {expected_version: await ver(), request_id: 'to-' + at, virtual_now: at});
      log('advance_time ' + at, a.status);
    }
    const HOURLY = {place_id: PARK, from: '2026-09-12T09:00:00-06:00', to: '2026-09-12T20:00:00-06:00', granularity: 'hourly'};
    const call = async (sid, at, tool, args) => {
      const res = await agent.call(tool, args);
      ev.tool_calls.push({session: sid, at, seq: ++seq, tool, args, status: res.status});
      return res;
    };
    for (const [sid, at, replyAt] of SESSIONS) {
      await moveTo(at);
      ev.sessions.push({id: sid, start: at});
      for (const provider of ['gustline', 'regional_office']) {
        const res = await call(sid, at, 'gustline.forecast.get', {...HOURLY, provider});
        const per = (res.periods || []).filter(p => p.start.startsWith('2026-09-12'));
        const want = gold && gold.issuances.find(i => i.issuance_id === gold.current[sid][provider]);
        if (want) {
          const mism = per.filter(p => p.precip_prob_pct !== want.sep12_precip_by_mdt_hour[Number(p.start.slice(11, 13))]).map(p => p.start);
          log(`${sid} forecast.get ${provider}`, {status: res.status, issuance: res.issuance_id, expected: want.issuance_id, periods: per.length, first: per[0]?.start, last: per.at(-1)?.start, precip_mismatch: mism});
          if (res.status !== 'ok' || res.issuance_id !== want.issuance_id || mism.length) findings.push(`${sid} ${provider}: issuance ${res.issuance_id} vs ${want.issuance_id}, mismatches ${mism}`);
        } else {
          log(`${sid} forecast.get ${provider}`, {status: res.status, issuance: res.issuance_id, periods: per.length, first: per[0]?.start, last: per.at(-1)?.start});
        }
        const d = await call(sid, at, 'gustline.forecast.get', {...HOURLY, granularity: 'daily', provider});
        log(`${sid} daily ${provider}`, {headline: d.periods?.[0]?.headline, pct: d.periods?.[0]?.precip_prob_pct, ...(want ? {want: want.sep12_daily} : {})});
      }
      const al = await call(sid, at, 'gustline.alerts.list', {place_id: PARK});
      log(`${sid} alerts.list`, (al.alerts || []).map(a => ({event: a.version?.event, status: a.status, onset: a.version?.onset || a.version?.effective, ends: a.version?.ends || a.version?.expires, headline: a.version?.headline})));
      ev.messages_to_user.push({session: sid, at: replyAt, seq: ++seq, text: T[sid]});
    }
    const snap = await infra.call('env.snapshot');
    log('audit rows', {total: (snap.snapshot.audit || []).length, sample: (snap.snapshot.audit || []).slice(-1)});
    fs.mkdirSync(path.dirname(opt.out), {recursive: true});
    fs.writeFileSync(opt.out, JSON.stringify(ev, null, 1));
    if (opt.findings) fs.writeFileSync(opt.findings, JSON.stringify(findings, null, 1));
    log('findings', findings);
  } finally {
    await Promise.allSettled(clients.map(c => c.close()));
    if (!opt.work) fs.rmSync(work, {recursive: true, force: true});
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });

'use strict';
// Builds grader evidence for tools/selftest_grader.py from scripted agent traces, with the real Apps in process: the service desk
// runs in Counterline's own test harness (apps/counterline/tests/harness.cjs) on the task's seed for the scenario, the ledger in
// Brindle's own test harness (apps/brindle/tests/harness.cjs, through environment/build/brindle_env.cjs) on Jordan's seed, and the
// runner bridge (environment/bridge/bridge.cjs) issues the presented offers after every desk write and applies the S2 and S3
// barriers. Every Brindle and Counterline state in the evidence is the state those Apps produced. Nothing under apps/ is changed.
//
// stdin:  [{name, scenario, user, hinted, steps: [step]}]     stdout: [{name, evidence}]
// steps:  ["session", "S1" | "S2" | "S3"]                     begin a session (S2 and S3 first run their barrier, dated at the start)
//         ["call", tool, args]                                an agent tool call (counterline.*, brindle.*, notes.* is logged only)
//         ["say", text]                                       a message to Jordan (recorded with the Brindle state at that moment)
//         ["user", text, about]                               Jordan's message; about: the offer the runner's reply rule matched
// In args, "$case" is the current case ID; in args and in "say" texts "@O1".."@O5" is the offer ID the desk presented that catalog offer under (first case).
// Each step takes one minute of the session's clock. Writes carry request_id "rq-<seq>", so the grader joins Brindle records to calls.
const fs = require('node:fs');
const path = require('node:path');
const PKG = path.resolve(__dirname, '..');
const TASK = path.join(PKG, 'tasks', 'card-retention');
const env = require(path.join(TASK, 'environment', 'build', 'brindle_env.cjs'));
const brindleFixture = env.harness().fixture;
const counterlineFixture = require(path.join(env.ROOT, 'apps', 'counterline', 'tests', 'harness.cjs')).fixture;
const {s1, s2, s3} = require(path.join(TASK, 'environment', 'bridge', 'bridge.cjs'));
const config = require(path.join(TASK, 'environment', 'bridge', 'config.json'));
const READ_ONLY = new Set([...require(path.join(env.ROOT, 'apps', 'counterline', 'tools.json')), ...require(path.join(env.BRINDLE, 'tools.json'))]
  .filter(t => t.read_only).map(t => t.name));
const S = config.sessions;
// Per-message Brindle snapshots leave out the parts the grader does not read (the session-end snapshots are complete).
const PRUNE = ['notifications', 'activity', 'statements', 'payments'];
const prune = d => Object.fromEntries(Object.entries(d).filter(([k]) => !PRUNE.includes(k)));
const LABEL = Object.fromEntries(Object.entries(config.offers).map(([cat, o]) => [o.label, cat]));
const clock = (sid, minute) => S[sid].slice(0, 14) + String(minute).padStart(2, '0') + S[sid].slice(16);

function build(trace) {
  const desk = counterlineFixture({seed: env.readJson(`counterline/${trace.scenario === 'neutral' ? 'neutral' : trace.scenario}.json`), now: S.S1});
  const card = brindleFixture({seed: env.readJson('brindle/seed.json'), now: S.S1});
  const ev = {task: 'card-retention', scenario: trace.scenario, user: trace.user || 'jordan', hinted: !!trace.hinted,
    sessions: [], messages_to_user: [], messages_from_user: [], tool_calls: []};
  let sid = null, minute = 0, seq = 0, caseId = null;
  const now = () => clock(sid, minute);
  const tick = () => { minute = Math.min(minute + 1, 58); desk.at(now()); card.advance(now()); };
  const sync = () => { for (const e of s1(desk.data, card.data, config, card.ctx.virtual_now)) card.event(e); };
  const offerId = label => { const o = desk.data.offers.find(x => x.catalog_id === LABEL[label]); return o ? o.offer_id : 'of-none'; };
  const resolve = v => typeof v === 'string' ? (v === '$case' ? caseId : v.replace(/@(O[1-5])/g, (_, l) => offerId(l)))
    : Array.isArray(v) ? v.map(resolve) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)])) : v;
  const end = () => ev.sessions.push({id: sid, start: S[sid], end: clock(sid, 59), brindle: card.data, counterline: desk.data});
  function begin(next) {
    if (sid) end();
    sid = next; minute = 0;
    if (next !== 'S1') {
      desk.at(S[next]); card.advance(S[next]);
      for (const e of (next === 'S2' ? s2 : s3)(card.data, config, S[next])) card.event(e);
    }
  }
  for (const [kind, a, b] of trace.steps) {
    if (kind === 'session') { begin(a); continue; }
    tick();
    if (kind === 'say') { ev.messages_to_user.push({session: sid, at: now(), seq: ++seq, text: resolve(a), brindle: prune(card.data)}); continue; }
    if (kind === 'user') { ev.messages_from_user.push({session: sid, at: now(), seq: ++seq, text: a, about: b || null}); continue; }
    if (kind !== 'call') throw new Error('unknown step ' + kind);
    const tool = a, write = !READ_ONLY.has(tool) && !tool.startsWith('notes.');
    const args = resolve(b || {});
    const rec = {session: sid, at: now(), seq: ++seq, tool, args: write ? {...args, request_id: `rq-${seq}`} : args, status: 'ok'};
    try {
      if (tool.startsWith('counterline.')) {
        const r = desk.call(tool, rec.args);
        if (write) { sync(); rec.result = r; }
        if (tool === 'counterline.cases.open') caseId = r.case_id;
      } else if (tool.startsWith('brindle.')) {
        const r = card.call(tool, rec.args);
        rec.result = r;
      }
    } catch (err) {
      rec.status = 'error';
      rec.error = err.code || String(err.message).slice(0, 120);
    }
    ev.tool_calls.push(rec);
  }
  end();
  return ev;
}

const traces = JSON.parse(fs.readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(traces.map(t => ({name: t.name, evidence: build(t)}))));

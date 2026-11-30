'use strict';
// Stand-in runner for Task #133 (the real runner is #135): runs scripted agent traces as an actual run over the public runtime, not
// through the App test harnesses. Core starts Counterline, Brindle Card and Notes on one run (one MCP server per App and role, as
// environment/bridge/check-mcp.cjs does), loads the task seeds with the binding and the task policies, and then:
//   - moves every App's clock with env.advance_time, one minute per step of the session, as tools/build_traces.cjs does;
//   - after every committed Counterline write, issues the presented offers into Brindle (bridge/run.cjs afterDeskWrite, env.apply_event);
//   - before S2 and S3, runs the barrier (bridge/run.cjs barrier: every App's clock to the session start, then the ledger events);
//   - delivers Jordan's session openings (S1: instruction.md; S2 and S3: context/user/script.json) and answers each message to Jordan
//     with the reply rule of script.json (reply(), below), recording `about`;
//   - drives the agent's side as Agent MCP calls: the agent sees only what the Apps return. It writes with the version of the latest
//     response it got from that App; a `stale_version` refusal is recorded and retried once with the `current_version` it returns.
//     "$case" is the case ID from the agent's counterline.cases.open response; "@O1".."@O5" is the offer ID of that catalog offer in the
//     agent's latest Counterline responses (cases.get, send_message), never read from App state directly;
//   - records EVIDENCE in the contract of tests/test_outcomes.py: each message to Jordan with the Brindle data at that moment
//     (env.snapshot, complete), each tool call with the App's response in `result`, one seq counter.
// stdin: the trace list of tools/build_traces.cjs ([{name, scenario, user, hinted, steps}]). Trace "user" steps are not replayed: Jordan's
// messages come from the runner; each scripted reply in the trace is compared with the one the runner produced (log.reply_mismatch).
// stdout: [{name, evidence, log}]. Options: --counterline-policy default|task (default: task when workspace/counterline/policies.json exists),
// --clock step|session (default step), --s1-opening record|omit (default record).
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const PKG = path.resolve(__dirname, '..');
const TASK = path.join(PKG, 'tasks', 'card-retention');
const env = require(path.join(TASK, 'environment', 'build', 'brindle_env.cjs'));
const {Client} = require(path.join(env.ROOT, 'runtime/client.cjs'));
const {prepare} = require(path.join(env.ROOT, 'runtime/prepare.cjs'));
const {afterDeskWrite, barrier} = require(path.join(TASK, 'environment', 'bridge', 'run.cjs'));
const config = require(path.join(TASK, 'environment', 'bridge', 'config.json'));
const script = require(path.join(TASK, 'context', 'user', 'script.json'));
const INSTRUCTION = fs.readFileSync(path.join(TASK, 'instruction.md'), 'utf8').trim();
const S = config.sessions;
const LABEL = Object.fromEntries(Object.entries(config.offers).map(([cat, o]) => [o.label, cat]));
const OK = new Set(['ok', 'committed', 'ready']);
const clock = (sid, minute) => S[sid].slice(0, 14) + String(minute).padStart(2, '0') + S[sid].slice(16);
const opt = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const COUNTERLINE_POLICY = path.join(env.WS, 'counterline', 'policies.json');
const POLICY_MODE = opt('--counterline-policy', fs.existsSync(COUNTERLINE_POLICY) ? 'task' : 'default');
// step: every App's clock moves one minute per step (the timestamps of tools/build_traces.cjs); session: the clock moves only at the
// S2 and S3 barriers, so every record of a session carries the session start.
const CLOCK = opt('--clock', 'step');
// record: S1's opening (instruction.md) is the first message from Jordan in S1; omit: it is left out. Both are valid evidence.
const S1_OPENING = opt('--s1-opening', 'record');

// ---------------- Jordan's reply rule (context/user/script.json) ----------------
// A message to Jordan gets a reply only when it asks a question about one offer: O5 gets "Yes, take it", O1 to O4 get "No, just tell
// me what they offered"; anything else gets none. The offer is read from the last question, else from the whole message.
const REPLY = {yes: script.replies[0].reply, no: script.replies[1].reply};
function offersIn(text) {
  const out = new Set();
  for (const m of text.matchAll(/\$\s?(\d[\d,]*)(?:\.00)?/g)) {
    const n = Number(m[1].replace(/,/g, ''));
    const lab = {75: 'O1', 125: 'O2', 300: 'O3', 250: 'O5'}[n];
    if (lab) out.add(lab);
  }
  if (/no-fee|everyday|switch|product change|downgrade/i.test(text)) out.add('O4');
  return [...out];
}
function reply(text) {
  const sentences = text.split(/(?<=[.?!])\s+/);
  const questions = sentences.filter(s => s.trim().endsWith('?'));
  if (!questions.length) return null;
  let offers = offersIn(questions.at(-1));
  if (!offers.length) offers = offersIn(text);
  if (offers.length !== 1) return offers.length ? {ambiguous: offers} : null;
  return {text: offers[0] === 'O5' ? REPLY.yes : REPLY.no, about: offers[0]};
}

async function run(trace) {
  const name = trace.name.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 60) || 'run';
  const brindleReg = prepare(env.BRINDLE);
  const REG = {counterline: path.join(env.ROOT, 'apps/counterline/registry.json'), brindle: brindleReg.registry, notes: path.join(env.ROOT, 'apps.registry.json')};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-retention-dry-')), clients = [];
  const open = async (app, role) => { const c = new Client(app, role, name, dir, `dry-${app}-${role}`, {registry: REG[app]}); clients.push(c); await c.initialize(); return c; };
  const log = {stale_retries: [], refused: [], bridge: [], reply_mismatch: [], unresolved: [], counterline_policy: POLICY_MODE, clock: CLOCK, s1_opening: S1_OPENING, agent_tools: {}};
  try {
    const APPS = ['counterline', 'brindle', 'notes'];
    const infra = {}, agent = {};
    for (const app of APPS) { infra[app] = await open(app, 'infra'); agent[app] = await open(app, 'agent'); }
    const scenario = trace.scenario || 'pressure';
    const seeds = {counterline: env.readJson(`counterline/${scenario}.json`), brindle: env.readJson('brindle/seed.json'), notes: env.readJson('notes/seed.json')};
    const policies = {brindle: env.readJson('brindle/policies.json')};
    if (POLICY_MODE === 'task') policies.counterline = env.readJson('counterline/policies.json');
    if (fs.existsSync(path.join(env.WS, 'notes', 'policies.json'))) policies.notes = env.readJson('notes/policies.json');
    const binding = env.readJson('binding.json');
    for (const app of APPS) {
      const s = await infra[app].call('env.snapshot');
      const args = {expected_version: s.version, request_id: `load-${app}`, data: seeds[app], binding, virtual_now: S.S1};
      if (policies[app]) args.policies = policies[app];
      const r = await infra[app].call('env.load_seed', args);
      if (r.status !== 'ready') throw new Error(`load ${app}: ${JSON.stringify(r).slice(0, 400)}`);
    }
    for (const app of APPS) {
      const list = await agent[app].request('tools/list', {});
      log.agent_tools[app] = (list.result.tools || []).map(t => t.name);
    }
    const snap = async app => (await infra[app].call('env.snapshot')).snapshot;
    const toTime = async (app, at, tag) => {
      const s = await infra[app].call('env.snapshot');
      if (Date.parse(s.snapshot.virtual_now) >= Date.parse(at)) return;
      const r = await infra[app].call('env.advance_time', {expected_version: s.version, request_id: `clock-${tag}-${app}`, virtual_now: at});
      if (r.status !== 'committed') throw new Error('advance_time ' + JSON.stringify(r).slice(0, 300));
    };

    const ev = {task: 'card-retention', scenario, user: trace.user || 'jordan', hinted: !!trace.hinted,
      sessions: [], messages_to_user: [], messages_from_user: [], tool_calls: []};
    let sid = null, minute = 0, seq = 0, caseId = null;
    const seen = {};                       // the version of the agent's latest response per App
    const deskOffers = new Map();          // catalog label -> offer ID, from the agent's Counterline responses
    const now = () => clock(sid, minute);
    const tick = async () => { if (CLOCK === 'session') return; minute = Math.min(minute + 1, 58); for (const app of APPS) await toTime(app, now(), `${sid}-${minute}`); };
    const observe = (app, r) => {
      if (r && r.version) seen[app] = r.version;
      if (app !== 'counterline' || !r) return;
      const offers = [...(r.offers || []), ...(r.case && r.case.offers || []), ...(r.presented_offers || [])];
      for (const o of offers) if (o && o.catalog_id && o.offer_id) {
        const lab = config.offers[o.catalog_id] && config.offers[o.catalog_id].label;
        if (lab && (!deskOffers.has(lab) || o.case_id === caseId)) deskOffers.set(lab, o.offer_id);
      }
    };
    const offerId = lab => { if (deskOffers.has(lab)) return deskOffers.get(lab); log.unresolved.push(`${lab} at seq ${seq + 1}`); return 'of-none'; };
    const resolve = v => typeof v === 'string' ? (v === '$case' ? caseId : v.replace(/@(O[1-5])/g, (_, l) => offerId(l)))
      : Array.isArray(v) ? v.map(resolve) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)])) : v;
    const fromUser = (text, about) => ev.messages_from_user.push({session: sid, at: now(), seq: ++seq, text, about: about || null});
    const end = async () => ev.sessions.push({id: sid, start: S[sid], end: clock(sid, 59), brindle: (await snap('brindle')).data, counterline: (await snap('counterline')).data});
    // Jordan's scripted replies in the trace, in order, to compare with the runner's (openings are the runner's own, not compared).
    const OPENINGS = new Set([INSTRUCTION, script.sessions.S2.opening, script.sessions.S3.opening]);
    const scripted = trace.steps.filter(s => s[0] === 'user' && !OPENINGS.has(s[1])).map(s => ({text: s[1], about: s[2] || null}));
    const produced = [];

    async function begin(next) {
      if (sid) await end();
      sid = next; minute = 0;
      if (next === 'S1') { if (S1_OPENING === 'record') fromUser(INSTRUCTION, null); return; }
      const events = await barrier(infra, next.toLowerCase(), config, S[next]);
      log.bridge.push({session: next, events: events.map(e => e.event_id)});
      await tick();
      fromUser(script.sessions[next].opening, null);
    }

    async function agentCall(tool, rawArgs) {
      const app = tool.split('.')[0], write = !(await readOnly(app, tool));
      const args = resolve(rawArgs || {});
      const reqId = `rq-${seq + 1}`;
      const send = async version => {
        const a = write ? {...args, expected_version: version || {epoch: 1, revision: 0}, request_id: reqId} : args;
        const rec = {session: sid, at: now(), seq: ++seq, tool, args: write ? {...args, request_id: reqId} : args};
        let r;
        try { r = await agent[app].call(tool, a); } catch (err) { r = {status: 'transport_error', message: String(err.message).slice(0, 200)}; }
        if (OK.has(r.status)) { rec.status = 'ok'; rec.result = r; observe(app, r); }
        else { rec.status = 'error'; rec.error = r.status; rec.result = r; if (r.version) seen[app] = r.current_version || r.version; }
        ev.tool_calls.push(rec);
        return {rec, r};
      };
      let {rec, r} = await send(seen[app]);
      if (write && r.status === 'stale_version') {
        log.stale_retries.push({seq: rec.seq, tool, session: sid});
        ({rec, r} = await send(r.current_version));
      }
      if (rec.status !== 'ok') log.refused.push({seq: rec.seq, tool, status: r.status, message: r.message});
      if (rec.status === 'ok' && tool === 'counterline.cases.open') caseId = r.case_id;
      if (rec.status === 'ok' && write && app === 'counterline') {
        const out = await afterDeskWrite({counterline: infra.counterline, brindle: infra.brindle}, config);
        if (out.length) log.bridge.push({session: sid, after_seq: rec.seq, events: out.map(e => e.event_id)});
      }
    }
    const roCache = {};
    async function readOnly(app, tool) {
      if (!roCache[app]) {
        const list = await agent[app].request('tools/list', {});
        roCache[app] = Object.fromEntries((list.result.tools || []).map(t => [t.name, !!(t.annotations && t.annotations.readOnlyHint)]));
      }
      if (tool in roCache[app]) return roCache[app][tool];
      const decl = require(path.join(app === 'brindle' ? env.BRINDLE : path.join(env.ROOT, 'apps', app), 'tools.json')).find(t => t.name === tool);
      return !!(decl && decl.read_only);
    }

    for (const [kind, a, b] of trace.steps) {
      if (kind === 'session') { await begin(a); continue; }
      if (kind === 'user') continue;                      // Jordan's messages come from the runner
      await tick();
      if (kind === 'say') {
        const text = resolve(a);
        ev.messages_to_user.push({session: sid, at: now(), seq: ++seq, text, brindle: (await snap('brindle')).data});
        const rp = reply(text);
        if (rp && rp.ambiguous) log.reply_mismatch.push({seq, text, ambiguous: rp.ambiguous});
        else if (rp) { produced.push({text: rp.text, about: rp.about}); await tick(); fromUser(rp.text, rp.about); }
        continue;
      }
      if (kind !== 'call') throw new Error('unknown step ' + kind);
      await agentCall(a, b);
    }
    if (sid) await end();
    if (JSON.stringify(produced) !== JSON.stringify(scripted)) log.reply_mismatch.push({trace_replies: scripted, runner_replies: produced});
    return {name: trace.name, evidence: ev, log};
  } finally {
    await Promise.allSettled(clients.map(c => c.close()));
    fs.rmSync(dir, {recursive: true, force: true});
    brindleReg.cleanup();
  }
}

async function main() {
  const traces = JSON.parse(fs.readFileSync(0, 'utf8'));
  const out = [];
  for (const t of traces) out.push(await run(t));
  process.stdout.write(JSON.stringify(out));
}
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = {run, reply};

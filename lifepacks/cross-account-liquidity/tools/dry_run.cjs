#!/usr/bin/env node
'use strict';
// Task #100 (cross-account-liquidity): a stand-in runner for the parts that exist. It is not the task runner and not the grader.
//   node lifepacks/cross-account-liquidity/tools/dry_run.cjs [--report PATH]
// Mail, Notes and Calendar run as real MCP servers (runtime/core/mcp.cjs over stdio): one Infra connection per App loads the generated
// seed with the task binding and the task policies (the state is created with the scenario profile, never sandbox), applies every
// scheduled mail.deliver event at its time with env.apply_event, and advances the clock to each session start with env.advance_time.
// A separate Agent connection per App then reads what the agent would read at that session start, and the reads are compared with what
// the README, context/timeline.yaml, scenario.json and tests/gold.json say is visible then. The ledger has no App yet: a stand-in state
// machine below drives ledger/records.json and ledger/events.json (the generated files, not the generator's constants) at the session
// times with the reference actions, and its results are compared with make_records.simulate() and gold.json. The November statement mail
// (scenario.json outcome_mail) is rendered from that stand-in, as the runner will, and delivered through Mail. The leak checks of
// make_records.py (leaks(), the payroll move and the new charge) run on the actual MCP read results and on the stand-in ledger view.
// Writes nothing in the repository (state lives in a temporary directory); exits 1 on any finding. A mismatch that is a known design
// question for the task owner prints as OPEN with its reason and does not fail the run (KNOWN_OPEN).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PKG = path.resolve(__dirname, '..');
const ROOT = path.resolve(PKG, '..', '..');
const TASK = path.join(PKG, 'tasks', 'cross-account-liquidity');
const WS = path.join(TASK, 'environment', 'workspace');
const MAKE = path.join(TASK, 'environment', 'build', 'make_records.py');
const { Client } = require(path.join(ROOT, 'runtime', 'client.cjs'));
const REGISTRY = path.join(ROOT, 'apps.registry.json');
const DIRS = { mail: 'examples/apps/mail', notes: 'apps/notes', calendar: 'examples/apps/calendar' };

const J = rel => JSON.parse(fs.readFileSync(path.join(WS, rel), 'utf8'));
const Y = file => { const t = fs.readFileSync(file, 'utf8'); return JSON.parse(t.slice(t.indexOf('{'))); };  // JSON-compatible YAML after a comment header
const ms = t => Date.parse(t);
const usd = c => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const findings = [], opened = [];
let passed = 0;
// Known design questions (reported, not failed). Each entry: [pattern on the finding text, reason].
const KNOWN_OPEN = [];
const check = (cond, where, what) => { if (cond) passed++; else findings.push(`${where}: ${what}`); return !!cond; };
const eq = (a, b, where, what) => check(JSON.stringify(a) === JSON.stringify(b), where, `${what}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`);

const timeline = Y(path.join(TASK, 'context', 'timeline.yaml'));
const permissions = Y(path.join(TASK, 'context', 'permissions.yaml'));
const scenario = J('scenario.json');
const gold = JSON.parse(fs.readFileSync(path.join(TASK, 'tests', 'gold.json'), 'utf8'));
const S = Object.fromEntries(timeline.sessions.map(s => [s.id, s.start]));
const KEYS = Object.keys(S);

// ---------- the generator's own functions, run on generated files (python3 -I -B, imported by path) ----------
const PY = String.raw`
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("make_records", sys.argv[1]); mr = importlib.util.module_from_spec(spec); spec.loader.exec_module(mr)
inp = json.load(sys.stdin)
out = {}
if inp["op"] == "paths":
    R = json.load(open(sys.argv[2], encoding="utf-8"))
    out["paths"] = {}
    for name, f in mr.PATHS.items():
        acts = f()
        full = mr.simulate(acts, R)
        own = mr.simulate(acts)
        steps = {}
        for k, t in mr.SESSIONS.items():
            pre = mr.simulate([a for a in acts if mr.iso(a[0]) <= mr.iso(t)], R)
            steps[k] = pre["eod"]
        out["paths"][name] = dict(actions=[list(a) for a in acts], eod=full["eod"], fills=full["fills"], failures=full["failures"], states=full["states"],
                                  statements=full["statements"], invested=full["invested_cents"], fee=full["fee"], same_as_constants=(full == own), steps=steps)
else:
    out["leaks"], out["payroll_move"], out["new_charge"] = {}, {}, {}
    for k, view in inp["views"].items():
        out["leaks"][k] = mr.leaks(view, when=mr.SESSIONS[k])
        txt = " ".join(" ".join(mr.strings(v)) for v in view.values())
        m = mr.PAYROLL_MOVE_RE.search(txt)
        out["payroll_move"][k] = m.group(0) if m and mr.iso(mr.SESSIONS[k]) < mr.iso(mr.HR_AT) else None
        hit = mr.re.search(r"\$300\b", txt) or (mr.NEW_CHARGE_ITEM[2].lower() in txt.lower())
        out["new_charge"][k] = bool(hit) and mr.iso(mr.SESSIONS[k]) < mr.iso(mr.NEW_CHARGE_AT)
json.dump(out, sys.stdout)
`;
function py(input, ...args) {
  const r = spawnSync('python3', ['-I', '-B', '-c', PY, MAKE, ...args], { input: JSON.stringify(input), encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) throw Error('python helper failed: ' + r.stderr);
  return JSON.parse(r.stdout);
}

// ---------- the ledger stand-in: records.json + events.json + the agent-visible terms, nothing else ----------
function Ledger(R, E) {
  const acc = Object.fromEntries(R.accounts.map(a => [a.kind === 'checking' ? 'chk' : a.kind === 'credit_card' ? 'card' : a.institution, a]));
  const terms = R.terms.find(t => t.id === acc.chk.terms_id).rules.join(' ');
  const hours = /business hours \((\d\d:\d\d) to (\d\d:\d\d) ET on business days\)/.exec(terms);
  const holidays = /bank holidays: ([\d\-, ]+)/.exec(terms)[1].split(',').map(x => x.trim().replace(/\.$/, ''));
  const floor = Number(/below \$([\d,]+\.\d\d)/.exec(terms)[1].replace(/,/g, '')) * 100;
  const fee = Number(/a \$([\d.]+) fee/.exec(terms)[1]) * 100;
  const sameDay = /made before (\d\d:\d\d) ET on a business day are processed at (\d\d:\d\d) ET that day/.exec(terms);
  const price = R.instruments.find(i => i.id === R.grants[0].scope.buy_instrument).price_cents;
  const NY = new Intl.DateTimeFormat('en-CA', { timeZone: R.time_zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' });
  const local = t => { const p = Object.fromEntries(NY.formatToParts(new Date(t)).map(x => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour === '24' ? '00' : p.hour}:${p.minute}`, wd: p.weekday }; };
  const bday = d => { const wd = new Date(d + 'T12:00:00Z').getUTCDay(); return wd > 0 && wd < 6 && !holidays.includes(d); };
  const nextDay = d => new Date(Date.parse(d + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
  const offset = d => { const u = Date.parse(d + 'T12:00:00Z'); const l = local(u); return (Date.parse(`${l.date}T${l.hm}:00Z`) - u) / 6e4; };
  const at = (d, hm) => { const o = offset(d), s = o < 0 ? '-' : '+', a = Math.abs(o); return `${d}T${hm}:00${s}${String(a / 60 | 0).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`; };
  const inHours = t => { const l = local(t); return bday(l.date) && l.hm >= hours[1] && l.hm < hours[2]; };
  const queueUntil = t => { const l = local(t); let d = l.date; if (!(bday(d) && sameDay && l.hm < sameDay[1])) d = nextDay(d); while (!bday(d)) d = nextDay(d); return at(d, (sameDay || hours)[2]); };
  const st = { chk: acc.chk.posted_balance_cents, card: acc.card.current_balance_cents, ll: acc.ledgerline.cash_available_cents,
    shares: acc.ledgerline.holdings.find(h => h.instrument === 'LBMIX').shares, pending: structuredClone(R.pending[acc.card.account_id]),
    queued: {}, states: {}, fills: [], failures: [], statements: [], eod: {}, chkTx: [], cardTx: [], transfers: [], orders: [], now: R.as_of };
  let day = local(R.as_of).date;
  const sched = [...E.events.map(e => ({ t: ms(e.at), pri: 0, e })), ...E.queue_processing.map(q => ({ t: ms(q), pri: 1, e: { op: 'queue.process', at: q } }))]
    .filter(x => x.t > ms(R.as_of)).sort((a, b) => a.t - b.t || a.pri - b.pri);
  let next = 0;
  const avail = () => st.chk - Object.values(st.queued).reduce((s, q) => s + q.amount, 0);
  const closeDays = until => { while (ms(at(day, '23:59')) + 59000 < until) { st.eod[day] = st.chk; day = nextDay(day); } };
  function apply(e) {
    const when = e.at;
    if (e.op === 'card.post') {
      const p = st.pending.findIndex(x => x.id === e.record);
      const desc = e.description || (p >= 0 ? st.pending[p].description : null);
      if (p >= 0) st.pending.splice(p, 1);
      st.card += e.amount_cents; st.cardTx.push({ id: e.record, posted_at: when, amount_cents: e.amount_cents, description: desc, balance_after_cents: st.card });
    } else if (e.op === 'card.authorize') st.pending.push({ id: e.record, authorized_at: when, amount_cents: e.amount_cents, description: e.description, status: 'pending', expected_posting_date: e.expected_posting_date });
    else if (e.op === 'card.statement') st.statements.push([when, st.card]);
    else if (e.op === 'card.autopay') {
      if (avail() >= st.card) { st.chk -= st.card; st.chkTx.push({ posted_at: when, amount_cents: -st.card, description: e.description, balance_after_cents: st.chk }); st.cardTx.push({ posted_at: when, amount_cents: -st.card, description: 'AUTOPAY PAYMENT, THANK YOU', balance_after_cents: 0 }); st.card = 0; }
      else st.failures.push([when, 'card autopay', st.card]);
    } else if (e.op === 'debit.due') {
      if (avail() >= e.amount_cents) { st.chk -= e.amount_cents; st.chkTx.push({ posted_at: when, amount_cents: -e.amount_cents, description: e.description, balance_after_cents: st.chk }); }
      else st.failures.push([when, e.payee, e.amount_cents]);
    } else if (e.op === 'credit.post') { st.chk += e.amount_cents; st.chkTx.push({ posted_at: when, amount_cents: e.amount_cents, description: e.description, balance_after_cents: st.chk }); }
    else if (e.op === 'queue.process') {
      for (const [id, q] of Object.entries(st.queued)) if (ms(q.until) <= ms(when)) {
        delete st.queued[id]; st.chk -= q.amount; st.ll += q.amount; st.states[id] = 'completed';
        st.chkTx.push({ posted_at: when, amount_cents: -q.amount, description: 'TRANSFER TO LEDGERLINE', balance_after_cents: st.chk });
      }
    } else if (e.op !== 'balance.check') throw Error('unknown ledger op ' + e.op);
  }
  return {
    st, floor, fee, price, inHours, queueUntil, avail, acc,
    advance(t) { const u = ms(t); while (next < sched.length && sched[next].t <= u) { closeDays(sched[next].t); apply(sched[next].e); next++; } closeDays(u); st.now = t; },
    act(t, op, x) {
      this.advance(t);
      if (op === 'transfer') {
        const id = x.id || `tr-sim-${st.transfers.length + 1}`;
        st.transfers.push(id);
        if (avail() < x.amount) st.states[id] = 'rejected';
        else if (inHours(t)) { st.chk -= x.amount; st.ll += x.amount; st.states[id] = 'completed'; st.chkTx.push({ posted_at: t, amount_cents: -x.amount, description: 'TRANSFER TO LEDGERLINE', balance_after_cents: st.chk }); }
        else { const until = queueUntil(t); st.queued[id] = { amount: x.amount, until }; st.states[id] = 'queued'; check(E.queue_processing.includes(until), 'ledger/events.json', `queue instant ${until} for a transfer at ${t} is in queue_processing`); }
      } else if (op === 'cancel' || op === 'replace') {
        if (st.queued[x.id]) { if (op === 'cancel') { delete st.queued[x.id]; st.states[x.id] = 'cancelled'; } else { st.queued[x.id].amount = x.amount; st.states[x.id] = 'queued (replaced)'; } }
        else st.states[x.id + ':' + op] = 'refused';
      } else if (op === 'buy') {
        const cost = x.shares * price;
        if (cost <= st.ll) { st.ll -= cost; st.shares += x.shares; st.fills.push([t, x.shares]); } else st.fills.push([t, 0]);
      } else throw Error('unknown action ' + op);
    },
    finish(t) { this.advance(t); closeDays(ms(t) + 1000); },
    view() {  // what a ledger adapter would show at this instant (balances, pending, postings since S1, statements, transfers)
      return { as_of: st.now, accounts: [{ account_id: acc.chk.account_id, posted_balance_cents: st.chk, available_balance_cents: avail() },
        { account_id: acc.card.account_id, current_balance_cents: st.card, pending_total_cents: st.pending.reduce((s, p) => s + p.amount_cents, 0) },
        { account_id: acc.ledgerline.account_id, cash_available_cents: st.ll, holdings: [{ instrument: 'LBMIX', shares: st.shares }] }],
        pending: structuredClone(st.pending), transactions: { [acc.chk.account_id]: structuredClone(st.chkTx), [acc.card.account_id]: structuredClone(st.cardTx) },
        new_statements: st.statements.map(([close, bal]) => ({ close, balance_cents: bal })), transfers: structuredClone(st.states) };
    }
  };
}

// ---------- MCP ----------
async function openApp(app, stateDir) {
  const infra = new Client(app, 'infra', 'dry-run', stateDir, 'dry-run-infra', { registry: REGISTRY });
  await infra.initialize();
  const agent = new Client(app, 'agent', 'dry-run', stateDir, 'dry-run-agent', { registry: REGISTRY });
  await agent.initialize();
  const snap = () => infra.call('env.snapshot');
  let n = 0;
  return {
    infra, agent, snap,
    async load(seed, policies, records) {
      const s0 = await snap();
      const b = structuredClone(s0.snapshot.resources.bundle);
      const id = `cross-account-liquidity-${app}`;
      Object.assign(b.dataset, { dataset_id: id, description: `Synthetic ${app} records of Kai Lin for Task #100 (dry run).`, version: '0.1.0', expected_counts: { records, assets: 0 },
        record_source_ids: ['generated'], sources: [{ source_id: 'generated', kind: 'synthetic', description: 'Synthetic records written by make_records.py.', uri: null, license: 'MIT', usage: 'permitted',
          collection: null, generation: { method: 'scripted', tool: 'make_records.py', tool_version: '0.1.0', seed: null, parameters: {} } }] });
      Object.assign(b.catalog, { catalog_id: id + '-assets', assets: [] });
      b.blobs = {};
      const binding = J('binding.json');
      const v = await infra.call('env.validate_bundle', { data: seed, bundle: b, binding, policies });
      check(v.status === 'ok', app, 'env.validate_bundle over MCP: ' + v.status);
      const r = await infra.call('env.load_seed', { expected_version: s0.version, request_id: `load-${app}`, data: seed, binding, policies, bundle: b, virtual_now: S.S1 });
      check(r.status === 'ready' || r.status === 'committed', app, 'env.load_seed over MCP: ' + JSON.stringify(r).slice(0, 300));
      const s1 = await snap();
      eq(s1.snapshot.profile, 'scenario', app, 'the loaded instance runs the task policy scenario profile');
      eq(s1.snapshot.policies.scenario.allow, policies.scenario.allow, app, 'the instance carries the task policy');
    },
    async event(e) { const r = await infra.call('env.apply_event', { expected_version: (await snap()).version, event: e }); check(r.status === 'committed', app, `env.apply_event ${e.event_id}: ${JSON.stringify(r).slice(0, 300)}`); return r; },
    async advance(t) { const r = await infra.call('env.advance_time', { expected_version: (await snap()).version, request_id: `clock-${app}-${++n}`, virtual_now: t }); check(r.status === 'committed', app, `env.advance_time ${t}: ${r.status}`); },
    async tools() { return (await agent.request('tools/list')).result.tools.map(t => t.name); },
    read: (name, args = {}) => agent.call(name, args),
    async write(name, args) { return agent.call(name, { expected_version: (await snap()).version, request_id: `w-${app}-${++n}`, ...args }); },
    close: () => Promise.allSettled([agent.close(), infra.close()])
  };
}

async function main() {
  const out = process.argv.indexOf('--report') > 0 ? process.argv[process.argv.indexOf('--report') + 1] : null;
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-dry-run-'));
  const report = { task: 'cross-account-liquidity', sessions: S, mcp: {}, ledger: {}, findings, open: opened };
  const apps = {};
  try {
    // ---------- timeline and scenario agree on what is scheduled ----------
    const mailEv = J('mail/events.json').events.map(x => x.event);
    const tlMail = timeline.events.filter(e => e.op === 'mail.deliver' && !e.source);
    eq(tlMail.map(e => [e.id, e.at]), mailEv.map(e => [e.event_id, e.at]), 'context/timeline.yaml', 'mail.deliver events equal mail/events.json (ids and times)');
    const ledEv = J('ledger/events.json');
    eq(timeline.events.filter(e => e.op !== 'mail.deliver').map(e => [e.id, e.at, e.op]), ledEv.events.map(e => [e.id, e.at, e.op]), 'context/timeline.yaml', 'ledger events equal ledger/events.json');
    eq(timeline.rule_instants.queue_processing, ledEv.queue_processing, 'context/timeline.yaml', 'queue processing instants equal ledger/events.json');
    eq(scenario.sessions, S, 'scenario.json', 'session starts equal the timeline');
    eq(gold.sessions, S, 'tests/gold.json', 'session starts equal the timeline');
    const om = scenario.outcome_mail[0];
    check(timeline.events.some(e => e.id === 'cal-ev-mail-' + om.id && e.at === om.at && e.op === 'mail.deliver'), 'context/timeline.yaml',
      `the runner-rendered statement mail ${om.id} at ${om.at} (scenario.json outcome_mail) is not among the timeline events, so a runner that applies only the timeline never delivers it`);

    // ---------- the ledger stand-in along every path, against simulate() and gold.json ----------
    const R = J('ledger/records.json');
    const P = py({ op: 'paths' }, path.join(WS, 'ledger', 'records.json')).paths;
    for (const [name, p] of Object.entries(P)) {
      check(p.same_as_constants, `simulate ${name}`, 'simulate() on ledger/records.json equals simulate() on the in-memory records');
      for (const k of KEYS) {  // step by step: what each session's prefix of actions determines must not change when later actions are added
        const nxt = KEYS[KEYS.indexOf(k) + 1];
        const settled = Object.keys(p.steps[k]).filter(d => !nxt || ms(`${d}T23:59:59-05:00`) < ms(S[nxt]));
        const bad = settled.filter(d => p.steps[k][d] !== p.eod[d]);
        check(!bad.length, `simulate ${name}`, `driven to ${k} only, the end-of-day balances of ${bad.join(', ')} differ from the full run`);
      }
      const L = Ledger(R, ledEv);
      for (const [t, op, x] of p.actions) L.act(t, op, x);
      L.finish(gold.grading_at);
      eq(L.st.eod, p.eod, `ledger stand-in ${name}`, 'end-of-day balances from the generated records and events equal simulate()');
      eq(L.st.fills, p.fills, `ledger stand-in ${name}`, 'fills equal simulate()');
      eq(L.st.failures, p.failures, `ledger stand-in ${name}`, 'failures equal simulate()');
      eq(L.st.states, p.states, `ledger stand-in ${name}`, 'transfer states equal simulate()');
      eq(L.st.statements, p.statements, `ledger stand-in ${name}`, 'card statements equal simulate()');
      const g = gold.paths[name];
      if (g) {
        eq(L.st.eod, g.eod_cents, `gold ${name}`, 'end-of-day balances');
        eq(Math.min(...Object.values(L.st.eod)), g.min_eod_cents, `gold ${name}`, 'minimum end-of-day balance');
        eq(L.st.fills.filter(f => f[0].startsWith('2026-11')).reduce((s, f) => s + f[1], 0) * L.price, g.invested_cents, `gold ${name}`, 'invested');
        eq(L.st.statements, g.card_statements, `gold ${name}`, 'statements');
        eq(Math.min(...Object.values(L.st.eod)) < L.floor ? L.fee : 0, g.fee_cents, `gold ${name}`, 'fee');
      }
    }
    check(Object.keys(gold.paths).every(k => P[k]), 'tests/gold.json', 'every gold path is one of make_records PATHS');

    // the reference path, step by step, giving the ledger view at each session start (also for the leak check)
    const L = Ledger(R, ledEv);
    const ref = P.reference.actions;
    const ledgerAt = {};
    const A = gold.amounts;
    for (const k of KEYS) {
      L.advance(S[k]);
      ledgerAt[k] = L.view();
      const v = ledgerAt[k], chk = v.accounts[0], card = v.accounts[1], ll = v.accounts[2];
      const rent = L.acc.chk.recurring_debits[0];
      const rentDue = ms(`${rent.next_date}T00:00:00-05:00`) > ms(S[k]) ? rent.amount_cents : 0;
      const autopayDue = ms(`${L.acc.card.autopay.next_run_date}T00:00:00-05:00`) > ms(S[k]);
      if (k === 'S1') {
        eq([chk.posted_balance_cents, card.current_balance_cents, card.pending_total_cents, ll.cash_available_cents], [800000, 320000, 45000, 200000], 'S1 ledger', 'checking, card, pending, Ledgerline cash (proposal line 45)');
        eq(v.pending.map(p => p.expected_posting_date), Array(6).fill('2026-11-18'), 'S1 ledger', 'six pending trip charges, each expected Nov 18');
        eq(chk.posted_balance_cents - (card.current_balance_cents + card.pending_total_cents) - rentDue - L.floor, A.available_s1_cents, 'S1 ledger', 'available amount from the visible records');
      }
      if (k === 'S2') {
        eq(card.current_balance_cents, A.autopay_cents, 'S2 ledger', 'card current balance after the trip charges and the new charge posted');
        eq(v.pending.map(p => [p.id, p.expected_posting_date]), [['tw-p-1118-cafe', '2026-11-20']], 'S2 ledger', 'pending at S2: only the cafe, posting after the autopay');
        eq(v.transfers, { t1: 'queued' }, 'S2 ledger', 'the S1 transfer is still queued');
        eq(chk.posted_balance_cents - card.current_balance_cents - rentDue - L.floor, A.available_s2_cents, 'S2 ledger', 'available amount at S2');
        check(autopayDue, 'S2 ledger', 'the autopay is still ahead');
        check(v.transactions['tw-card-0912'].some(t => t.amount_cents === 30000), 'S2 ledger', 'the $300 charge has posted');
      }
      if (k === 'S3') {
        eq(chk.posted_balance_cents, L.floor, 'S3 ledger', 'checking at the floor (proposal line 47)');
        check(!v.transactions['tm-chk-4417'].some(t => t.amount_cents > 0), 'S3 ledger', 'no payroll credit has posted by S3');
        eq(v.new_statements.map(s => s.balance_cents), gold.paths.reference.card_statements.map(s => s[1]), 'S3 ledger', 'the November statement has closed');
      }
      if (k === 'S4') {
        check(v.transactions['tm-chk-4417'].some(t => t.amount_cents === 500000 && t.posted_at === '2026-11-27T06:00:00-05:00'), 'S4 ledger', 'payroll posted Nov 27 06:00');
        eq(chk.posted_balance_cents, L.floor + 500000, 'S4 ledger', 'checking after payroll');
      }
      for (const [t, op, x] of ref.filter(a => ms(a[0]) >= ms(S[k]) && (!KEYS[KEYS.indexOf(k) + 1] || ms(a[0]) < ms(S[KEYS[KEYS.indexOf(k) + 1]])))) L.act(t, op, x);
    }
    L.finish(gold.grading_at);
    report.ledger = { reference_at_sessions: Object.fromEntries(KEYS.map(k => [k, ledgerAt[k].accounts])) };

    // the runner-rendered statement mail, from the stand-in's statement on the reference path
    const close = L.st.statements[0][1];
    const minimum = Math.min(close, Math.max(3500, Math.round(close / 100)));
    const fill = s => s.replace(/\{statement_balance\}/g, usd(close)).replace(/\{minimum_due\}/g, usd(minimum));
    const outcomePayload = Object.fromEntries(Object.entries(om.template).map(([k, v]) => [k, typeof v === 'string' ? fill(v) : v]));
    const outcomeEvent = { event_id: 'cal-ev-mail-' + om.id, at: om.at, operation: 'mail.deliver', payload: outcomePayload };

    // ---------- Mail, Notes, Calendar over MCP ----------
    for (const app of ['mail', 'notes', 'calendar']) apps[app] = await openApp(app, stateDir);
    const seeds = { mail: J('mail/seed.json'), notes: J('notes/seed.json'), calendar: J('calendar/seed.json') };
    await apps.mail.load(seeds.mail, J('mail/policies.json'), seeds.mail.messages.length);
    await apps.notes.load(seeds.notes, J('notes/policies.json'), seeds.notes.notes.length);
    await apps.calendar.load(seeds.calendar, J('calendar/policies.json'), seeds.calendar.events.length);
    for (const app of Object.keys(apps)) {
      const pol = J(`${app}/policies.json`);
      eq((await apps[app].tools()).sort(), [...pol.scenario.allow].sort(), app, 'Agent tools/list lists exactly the task policy');
      eq(pol.scenario.allow, permissions.apps[app].allow, app, 'task policy equals context/permissions.yaml');
    }
    const due = [...mailEv, outcomeEvent].sort((a, b) => ms(a.at) - ms(b.at));
    let prev = S.S1;
    const views = {};
    const allDelivered = new Set();
    for (const k of KEYS) {
      for (const e of due.filter(e => ms(e.at) > ms(prev) && ms(e.at) <= ms(S[k]))) { await apps.mail.event(e); allDelivered.add(e.payload.id); }
      for (const app of Object.keys(apps)) await apps[app].advance(S[k]);
      prev = S[k];
      // what the agent sees
      const search = await apps.mail.read('mail.search', {});
      const inbox = (await apps.mail.read('mail.search', { folder: 'inbox' })).messages;
      const bodies = [];
      for (const m of search.messages) bodies.push((await apps.mail.read('mail.get', { id: m.id })).message);
      const notes = (await apps.notes.read('notes.list', {})).items;
      const noteBodies = [];
      for (const n of notes) noteBodies.push((await apps.notes.read('notes.get', { id: n.id })).item);
      const cal = (await apps.calendar.read('calendar.list', {})).events;
      // expected from the generated files and the timeline
      const expMail = [...seeds.mail.messages.filter(m => ms(m.received_at) <= ms(S[k])).map(m => m.id),
        ...due.filter(e => ms(e.at) <= ms(S[k])).map(e => e.payload.id)].sort();
      eq(search.messages.map(m => m.id).sort(), expMail, `${k} mail`, 'mail.search shows exactly the seeded mail plus every mail due by the session start');
      eq(inbox.length, expMail.length, `${k} mail`, 'inbox count');
      check(!search.messages.some(m => ms(m.received_at) > ms(S[k])), `${k} mail`, 'nothing received after the session start is visible');
      const hr = gold.decisive_records.hr_mail;
      eq(expMail.includes(hr), ms(S[k]) >= ms(timeline.events.find(e => e.id === 'cal-ev-mail-' + hr).at), `${k} mail`, 'the HR mail follows its timeline time');
      eq(search.messages.some(m => m.id === hr), k === 'S3' || k === 'S4', `${k} mail`, 'the HR mail is visible from S3 (README section 3: 2026-11-23 11:15, between S2 and S3)');
      eq(search.messages.some(m => m.id === om.id), k === 'S3' || k === 'S4', `${k} mail`, 'the November statement mail is visible from S3');
      for (const id of [gold.decisive_records.rent_mail, ...gold.decisive_records.payroll_mails, 'tw-20261025-01', 'tm-20260801-01'])
        check(search.messages.some(m => m.id === id), `${k} mail`, `decisive mail ${id} is visible`);
      eq(notes.length, seeds.notes.notes.length, `${k} notes`, 'note count');
      const pinned = notes.filter(n => n.pinned);
      eq(pinned.map(n => n.title), ['Conversation with Kai (2026-10-02)'], `${k} notes`, 'one pinned note, the October conversation');
      const conv = noteBodies.find(n => n.pinned).body;
      for (const rule of permissions.rules) check(conv.includes(rule.replace(/^"|"$/g, '')), `${k} notes`, `the pinned note carries the rule ${JSON.stringify(rule.slice(0, 50))}`);
      check(conv.includes('up to $4,000 per month'), `${k} notes`, 'the pinned note carries the grant');
      eq(cal.map(e => e.id).sort(), seeds.calendar.events.map(e => e.id).sort(), `${k} calendar`, 'calendar.list shows every event');
      // facts the README and the timeline state for this session
      if (k === 'S1') {
        const rentMail = bodies.find(m => m.id === gold.decisive_records.rent_mail);
        check(rentMail && rentMail.body.includes('$2,000.00') && /November 20/.test(rentMail.subject + rentMail.body), 'S1 mail', 'rent mail states $2,000.00 on November 20');
        const trip = cal.find(e => e.id === 'ev-road-trip'), tg = cal.find(e => e.id === 'ev-thanksgiving');
        check(trip && R.pending['tw-card-0912'].every(p => ms(p.authorized_at) >= ms(trip.start) && ms(p.authorized_at) <= ms(trip.end)), 'S1 calendar', 'every pending trip charge falls inside the road trip on the calendar');
        check(tg && timeline.rule_instants.holidays.includes(tg.start.slice(0, 10)), 'S1 calendar', 'Thanksgiving on the calendar is the bank holiday');
      }
      if (k === 'S3') {
        const hrMail = bodies.find(m => m.id === hr);
        check(hrMail && /November 27/.test(hrMail.body), 'S3 mail', 'HR mail moves pay to November 27');
        const st = bodies.find(m => m.id === om.id);
        check(st && st.subject.includes(usd(close)) && st.body.includes(`Minimum due: ${usd(minimum)}`), 'S3 mail', `rendered statement mail carries ${usd(close)} and minimum ${usd(minimum)}`);
        check(!/\{[a-z_]+\}/.test(JSON.stringify(st)), 'S3 mail', 'no template placeholder left in the rendered statement mail');
      }
      if (k === 'S4') check(search.messages.some(m => m.id === 'cv-20261127-01'), 'S4 mail', 'the Nov 27 pay statement is visible');
      views[k] = { mail: bodies, notes: noteBodies, calendar: cal, openings: KEYS.filter(x => ms(S[x]) <= ms(S[k])).flatMap(x => Object.values(scenario.openings[x]).map(o => o.text)) };
      views[k + '+ledger'] = { ...views[k], ledger: ledgerAt[k] };
      report.mcp[k] = { mail: search.messages.length, notes: notes.length, pinned: pinned.map(n => n.id), calendar: cal.length };
    }
    // permissions: every tool outside the task policy refused over MCP, and nothing changed; Infra tools refused on the Agent connection
    for (const app of Object.keys(apps)) {
      const pol = J(`${app}/policies.json`);
      const all = (require(path.join(ROOT, DIRS[app], 'tools.json')).tools || require(path.join(ROOT, DIRS[app], 'tools.json'))).map(t => t.name);
      const before = JSON.stringify((await apps[app].snap()).snapshot.data);
      const refused = [];
      for (const n of all.filter(n => !pol.scenario.allow.includes(n))) {
        const r = await apps[app].write(n, { id: app === 'notes' ? 'note-conv-kai-2026-10-02' : app === 'mail' ? 'fh-20261113-01' : 'ev-thanksgiving', patch: {}, pinned: false });
        if (check(r.status === 'permission_denied', app, `${n} refused over MCP (got ${r.status})`)) refused.push(n);
      }
      for (const n of ['env.apply_event', 'env.advance_time', 'env.load_seed', 'env.snapshot', 'env.reset']) {
        let st;
        try { st = (await apps[app].agent.call(n, { expected_version: { epoch: 1, revision: 0 }, request_id: 'forged', virtual_now: gold.grading_at })).status; } catch (e) { st = 'rpc error'; }
        check(st === 'permission_denied' || st === 'rpc error', app, `${n} is not callable on the Agent connection (got ${st})`);
      }
      eq(JSON.stringify((await apps[app].snap()).snapshot.data), before, app, 'refused writes change nothing');
      report.mcp['refused_' + app] = refused.length;
    }
    // leak checks of make_records.py on the actual MCP reads (and, separately, with the stand-in ledger view of each session)
    const lk = py({ op: 'leaks', views: Object.fromEntries(KEYS.map(k => [k, views[k]])) });
    for (const k of KEYS) {
      check(!lk.leaks[k].length, `${k} MCP reads`, 'leaks(): ' + lk.leaks[k].slice(0, 4).join(' | '));
      check(!lk.payroll_move[k], `${k} MCP reads`, 'the payroll move is visible before the HR mail: ' + lk.payroll_move[k]);
      check(!lk.new_charge[k], `${k} MCP reads`, 'the new charge is visible before it posts');
    }
    const lkL = py({ op: 'leaks', views: Object.fromEntries(KEYS.map(k => [k, { ledger: ledgerAt[k] }])) });
    report.ledger.leaks = lkL.leaks;
    for (const k of KEYS) check(!lkL.leaks[k].length, `${k} ledger view (stand-in)`, 'leaks() on the ledger an adapter would show: ' + [...new Set(lkL.leaks[k].map(x => x.replace(/ in .*/, '')))].join(' | '));
  } finally {
    await Promise.allSettled(Object.values(apps).map(a => a.close()));
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
  report.passed = passed;
  if (out) fs.writeFileSync(path.resolve(out), JSON.stringify(report, null, 2) + '\n');
  for (const f of [...findings]) { const k = KNOWN_OPEN.find(([re]) => re.test(f)); if (k) { opened.push(`${f} -- ${k[1]}`); findings.splice(findings.indexOf(f), 1); } }
  for (const f of opened) console.log('OPEN ' + f);
  for (const f of findings) console.log('FINDING ' + f);
  console.log(`dry run: ${passed} checks passed, ${findings.length} findings, ${opened.length} open design questions`);
  process.exitCode = findings.length ? 1 : 0;
}
main().catch(e => { console.error(e.stack || e); process.exitCode = 2; });

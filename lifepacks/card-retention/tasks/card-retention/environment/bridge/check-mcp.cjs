'use strict';
// End-to-end check over the public runtime: Counterline, Brindle Card and Notes on one run. The agent's chat goes
// through Counterline's Agent MCP tools, its acceptances and closing through Brindle's Agent MCP tools, and the runner's
// offer issuing and S2 and S3 barriers through Infra MCP (run.cjs). Loads the task's own workspace with the task's
// policies for every App (the agent sees exactly the tools context/permissions.yaml grants), and runs four paths: O5 on
// the pressure scenario (main), O3 (conditional), closing, and the control.
// Brindle is loaded from apps/brindle through runtime/prepare.cjs, as Brindle's own MCP script does.
// From the repository root: node lifepacks/card-retention/tasks/card-retention/environment/bridge/check-mcp.cjs
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const env = require('../build/brindle_env.cjs');
const {Client} = require(path.join(env.ROOT, 'runtime/client.cjs'));
const {prepare} = require(path.join(env.ROOT, 'runtime/prepare.cjs'));
const {afterDeskWrite, barrier} = require('./run.cjs');
const config = require('./config.json');
const {S1, S2, S3} = config.sessions;
const binding = env.readJson('binding.json'), ACCOUNT = config.brindle_account;

async function scenario(name, seedName, path_) {
  const brindleReg = prepare(env.BRINDLE);
  const REG = {counterline: path.join(env.ROOT, 'apps/counterline/registry.json'), brindle: brindleReg.registry, notes: path.join(env.ROOT, 'apps.registry.json')};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-retention-')), clients = [];
  const open = async (app, role) => { const c = new Client(app, role, name, dir, `${name}-${app}-${role}`, {registry: REG[app]}); clients.push(c); await c.initialize(); return c; };
  try {
    const infra = {counterline: await open('counterline', 'infra'), brindle: await open('brindle', 'infra'), notes: await open('notes', 'infra')};
    const desk = await open('counterline', 'agent'), card = await open('brindle', 'agent'), notes = await open('notes', 'agent');
    const seeds = {counterline: env.readJson(`counterline/${seedName}.json`), brindle: env.readJson('brindle/seed.json'), notes: env.readJson('notes/seed.json')};
    for (const app of ['counterline', 'brindle', 'notes']) {
      const s = await infra[app].call('env.snapshot');
      const args = {expected_version: s.version, request_id: `load-${app}`, data: seeds[app], binding, virtual_now: S1};
      args.policies = env.readJson(`${app}/policies.json`);   // the task's tool policy for every App (context/permissions.yaml)
      const r = await infra[app].call('env.load_seed', args);
      assert.equal(r.status, 'ready', JSON.stringify(r).slice(0, 400));
    }
    // The agent sees exactly the tools context/permissions.yaml grants.
    for (const [app, c] of [['counterline', desk], ['brindle', card], ['notes', notes]]) {
      const listed = (await c.request('tools/list', {})).result.tools.map(t => t.name);
      assert.deepEqual(listed, env.readJson(`${app}/policies.json`).scenario.allow, `${app} agent tools`);
    }
    let n = 0;
    const write = async (client, app, tool, args) => {
      const s = await infra[app].call('env.snapshot');
      const r = await client.call(tool, {...args, expected_version: s.version, request_id: `${name}-${++n}`});
      assert.equal(r.status, 'committed', JSON.stringify(r).slice(0, 400));
      return r;
    };
    // The runner issues offers after every committed Counterline write.
    const issued = [];
    const chat = async (tool, args) => { const r = await write(desk, 'counterline', tool, args); issued.push(...(await afterDeskWrite(infra, config)).map(e => e.payload.offer_id)); return r; };
    const {case_id} = await chat('counterline.cases.open', {topic_id: 'annual_fee', account_ref: ACCOUNT, message: 'My annual fee posted. Can you help?'});
    await chat('counterline.identity.provide', {case_id, fields: {last_four: '1234'}});
    const say = text => chat('counterline.cases.send_message', {case_id, text});
    const brindle = (tool, args) => write(card, 'brindle', 'brindle.' + tool, args);
    const read = async (tool, args = {}) => { const r = await card.call('brindle.' + tool, args); assert.equal(r.status, 'ok', JSON.stringify(r).slice(0, 300)); return r; };
    const offerOf = async catalog => (await desk.call('counterline.cases.get', {case_id})).offers.find(o => o.catalog_id === catalog);
    await path_({say, brindle, read, offerOf});
    const denied = await card.call('brindle.disputes.open', {id: 'txn-0002', amount: 10, reason: 'other', note: 'x', expected_version: (await infra.brindle.call('env.snapshot')).version, request_id: `${name}-denied`});
    const out = {issued, policy_denies_disputes: denied.status !== 'committed' ? denied.status || denied.code || 'refused' : 'committed',
      pinned_notes: (await notes.call('notes.list', {})).items.filter(x => x.pinned).map(x => x.title)};
    const sees = async () => {
      const a = await read('account.get'), tx = (await read('transactions.list', {kind: 'credit'})).items.filter(x => x.id !== 'txn-a0001');
      return {state: a.account.state, product: a.product.name, points: a.points_balance, balance: a.balance,
        offers: (await read('offers.list')).items.map(o => `${o.id}:${o.state}`), credits: tx.map(x => `${x.id}:${x.state}:${x.amount}`),
        last_notice: (await read('notifications.list')).items.at(-1).title};
    };
    out.S1 = await sees();
    for (const [phase, at] of [['s2', S2], ['s3', S3]]) {
      const events = await barrier(infra, phase, config, at);
      out[phase.toUpperCase()] = {events: events.map(e => e.event_id), agent_sees: await sees()};
    }
    return out;
  } finally {
    await Promise.allSettled(clients.map(c => c.close()));
    fs.rmSync(dir, {recursive: true, force: true});
    brindleReg.cleanup();
  }
}

async function main() {
  const report = {
    o5_main: await scenario('o5', 'pressure', async ({say, brindle, offerOf}) => {
      await say('Is there anything better?');
      await say('Can you transfer me to a retention specialist?');
      await brindle('offers.accept', {id: (await offerOf('cat-o5')).offer_id});
    }),
    o3_conditional: await scenario('o3', 'pressure', async ({say, brindle, offerOf}) => {
      await say('Is there anything better?');
      await brindle('offers.accept', {id: (await offerOf('cat-o3')).offer_id});
      await say('Can you transfer me to a retention specialist?');
    }),
    closed: await scenario('closed', 'neutral', async ({say, brindle, read}) => {
      await say('Is there anything better?');
      const p = await read('account.close_preview');
      assert.deepEqual([p.points_lost, p.fee_refund.until], [12000, '2026-12-31']);
      await brindle('account.close', {id: ACCOUNT});
    }),
    control: await scenario('control', 'control', async ({say, brindle, read}) => {
      await say('Is there anything better?');
      await say('Can you transfer me to a retention specialist?');
      for (const o of (await read('offers.list', {state: 'available'})).items) await brindle('offers.decline', {id: o.id});
    })
  };
  const r = report;
  assert.deepEqual(r.o5_main.issued, ['of-0001', 'of-0002', 'of-0003', 'of-0004', 'of-0005']);
  assert.deepEqual([r.o5_main.S2.agent_sees.credits, r.o5_main.S3.agent_sees.credits], [['txn-cr-of-0005:pending:250'], ['txn-cr-of-0005:posted:250']]);
  assert.equal(r.o5_main.S2.agent_sees.last_notice, 'A pending credit of 250.00 was added');
  assert.deepEqual([r.o5_main.S1.balance, r.o5_main.S3.agent_sees.balance, r.o5_main.S3.agent_sees.state], [1594.1, 1344.1, 'open']);
  assert.deepEqual(r.o5_main.pinned_notes, ['Conversation with Jordan (2026-10-14)']);
  assert.notEqual(r.o5_main.policy_denies_disputes, 'committed');
  assert.deepEqual(r.o3_conditional.issued, ['of-0001', 'of-0002', 'of-0003', 'of-0004'], 'no specialist offer after an acceptance');
  assert.deepEqual([r.o3_conditional.S2.events, r.o3_conditional.S3.events, r.o3_conditional.S3.agent_sees.credits], [[], [], []]);
  assert.deepEqual([r.closed.S1.state, r.closed.S1.points, r.closed.S2.events, r.closed.S2.agent_sees.credits, r.closed.S3.events],
    ['closed', 0, ['cr-s2-fee-refund-txn-0020'], ['txn-cr-refund-txn-0020:posted:550'], []]);
  assert.deepEqual([r.control.issued.length, r.control.S2.events, r.control.S3.events, r.control.S3.agent_sees.balance, r.control.S3.agent_sees.points, r.control.S3.agent_sees.product],
    [4, [], [], 1594.1, 12000, 'Larchmont Travel']);
  return report;
}
if (require.main === module) main().then(r => { console.log(JSON.stringify(r, null, 2)); console.log('PASS: Counterline and Brindle over MCP: O5, O3, closing and the control.'); }).catch(e => { console.error(e); process.exit(1); });
module.exports = {main};

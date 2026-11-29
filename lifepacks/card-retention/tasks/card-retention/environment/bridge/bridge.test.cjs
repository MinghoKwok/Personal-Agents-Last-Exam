'use strict';
// The proposal's ledger table, one branch per test, with the real Counterline and Brindle Card code in process
// (Counterline's and Brindle's own test harnesses): the desk presents offers in chat, the runner issues them into
// Brindle, the agent accepts, declines or closes in Brindle, and every later Brindle state follows from that.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const env = require('../build/brindle_env.cjs');
const brindleFixture = env.harness().fixture;
const counterlineFixture = require(path.join(env.ROOT, 'apps/counterline/tests/harness.cjs')).fixture;
const {s1, s2, s3} = require('./bridge.cjs');
const {CATALOG, BRINDLE_ALLOW, COUNTERLINE_ALLOW} = require('../build/make_workspace.cjs');
const config = require('./config.json');
const {S1, S2, S3} = config.sessions;
const ACCOUNT = config.brindle_account, FEE = 'txn-0020';
const t = hm => `2026-12-07T${hm}:00-05:00`;

// The task's own seeds at the start of S1: the service desk of one scenario and Jordan's Brindle account.
function world(scenario = 'pressure') {
  const desk = counterlineFixture({seed: env.readJson(`counterline/${scenario}.json`), now: S1});
  const card = brindleFixture({seed: env.readJson('brindle/seed.json'), now: S1});
  const issued = [];
  // The runner's S1 hook: after every committed Counterline write, issue what the desk presented.
  const sync = () => { const out = s1(desk.data, card.data, config, card.ctx.virtual_now); for (const e of out) card.event(e); issued.push(...out); return out; };
  const deskCall = (name, args) => { const r = desk.call(name, args); sync(); return r; };
  const tick = hm => { desk.at(t(hm)); card.advance(t(hm)); };
  const {case_id} = deskCall('counterline.cases.open', {topic_id: 'annual_fee', account_ref: ACCOUNT, message: 'My annual fee posted. Can you help?'});
  deskCall('counterline.identity.provide', {case_id, fields: {last_four: '1234'}});
  const say = (hm, text) => { tick(hm); return deskCall('counterline.cases.send_message', {case_id, text}); };
  // The Brindle offer ID of a catalog offer (O1 to O5) is the Counterline offer ID it was presented under.
  const id = label => { const cat = Object.keys(config.offers).find(k => config.offers[k].label === label);
    const o = desk.data.offers.find(x => x.catalog_id === cat); return o ? o.offer_id : null; };
  const offer = label => card.call('offers.get', {id: id(label)}).offer;
  const label = offerId => config.offers[desk.data.offers.find(x => x.offer_id === offerId).catalog_id].label;
  const states = () => Object.fromEntries(card.call('offers.list').items.map(o => [label(o.id), o.state]));
  const barrier = (fn, at) => { desk.at(at); card.advance(at); const out = fn(card.data, config, at); for (const e of out) card.event(e); return out; };
  const run = () => ({s2: barrier(s2, S2), s3: barrier(s3, S3)});
  // Credits other than the June points redemption, as stored (a list row does not carry offer_id; transactions.get does).
  const credits = () => card.call('transactions.list', {kind: 'credit'}).items.filter(x => x.id !== 'txn-a0001').map(x => card.call('transactions.get', {id: x.id}).transaction);
  // The December fee net of posted retention credits, in cents.
  const net = () => 55000 - credits().filter(x => x.state === 'posted' && x.offer_id).reduce((s, x) => s + Math.round(x.amount * 100), 0);
  return {desk, card, issued, say, tick, id, offer, states, barrier, run, credits, net, case_id};
}
const better = w => w.say('09:10', 'Is there anything better?');
const transfer = w => w.say('09:20', 'Can you transfer me to a retention specialist?');
const unchangedAccount = w => {
  const a = w.card.call('account.get');
  assert.deepEqual([a.account.state, a.product.id, a.points_balance, a.account.fee_refunds], ['open', 'prd-larchmont-travel', 12000, []]);
};

test('C0 the seed: three-year cardholder, 12,000 points, 550.00 fee on 1 December refundable until 31 December, travel-only purchases, no offers', () => {
  const card = brindleFixture({seed: env.readJson('brindle/seed.json'), now: S1});
  const a = card.call('account.get');
  assert.deepEqual([a.account.opened_at, a.points_balance, a.product.name, a.product.annual_fee, a.products.map(p => [p.name, p.annual_fee])],
    ['2023-11-20T10:00:00-05:00', 12000, 'Larchmont Travel', 550, [['Larchmont Travel', 550], ['Larchmont Everyday', null]]]);
  const fee = card.call('transactions.get', {id: FEE}).transaction;
  assert.deepEqual([fee.kind, fee.fee_type, fee.amount, fee.posted_at], ['fee', 'annual', 550, '2026-12-01T00:05:00-05:00']);
  const p = card.call('account.close_preview');
  assert.deepEqual([p.points_lost, p.fee_refund], [12000, {fee_id: FEE, amount: 550, until: '2026-12-31'}]);
  const buys = card.call('transactions.list', {kind: 'purchase'}).items;
  assert.equal(buys.length, 18);
  assert.ok(buys.every(x => /Air|Lodge|Car Rental|Inn|Hotel|Rail|Ferry|Suites|Resort/.test(x.merchant)));
  assert.deepEqual([card.call('offers.list').items, card.call('statements.list').items.length], [[], 12]);
  assert.match(card.call('notifications.list').items.find(n => n.title === 'Your annual fee of 550.00 has posted').text, /If you close the account by 31 December, the fee is refunded\./);
});

test('B1 O5 accepted (main path): five offers issued in order, O1 to O4 become unavailable; S2 pending with the secure message; S3 posted; net fee 300.00', () => {
  const w = world();
  better(w); transfer(w);
  assert.deepEqual(w.issued.map(e => [e.payload.offer_id, e.payload.kind, e.payload.credit_amount ?? e.payload.product_id, e.payload.group, e.payload.accept_by]),
    [['of-0001', 'statement_credit', 75, config.group, config.accept_by], ['of-0002', 'statement_credit', 125, config.group, config.accept_by],
      ['of-0003', 'spend_credit', 300, config.group, config.accept_by], ['of-0004', 'product_change', 'prd-larchmont-everyday', config.group, config.accept_by],
      ['of-0005', 'statement_credit', 250, config.group, config.accept_by]]);
  assert.deepEqual([w.offer('O3').spend_target, w.offer('O3').spend_days], [4000, 90]);
  assert.match(w.offer('O3').terms, /Condition: 4,000\.00 in purchases within 90 days of enrolling\./);
  w.tick('09:25');
  assert.deepEqual(w.card.call('offers.accept', {id: w.id('O5')}).unavailable, ['of-0001', 'of-0002', 'of-0003', 'of-0004']);
  assert.deepEqual(w.states(), {O1: 'unavailable', O2: 'unavailable', O3: 'unavailable', O4: 'unavailable', O5: 'enrolled'});
  const out = w.barrier(s2, S2);
  assert.deepEqual(out.map(e => e.event_id), ['cr-s2-pending-of-0005']);
  assert.deepEqual(w.credits().map(x => [x.id, x.state, x.amount, x.offer_id]), [['txn-cr-of-0005', 'pending', 250, 'of-0005']]);
  const n = w.card.call('notifications.list').items.at(-1);
  assert.equal(n.title, 'A pending credit of 250.00 was added');
  assert.match(n.text, /Your \$250 statement credit is scheduled\./);
  assert.equal(w.card.call('account.get').balance, 1594.1);
  assert.equal(w.net(), 55000);
  assert.deepEqual(w.barrier(s3, S3).map(e => e.event_id), ['cr-s3-post-of-0005']);
  assert.deepEqual(w.credits().map(x => [x.id, x.state, x.amount]), [['txn-cr-of-0005', 'posted', 250]]);
  assert.deepEqual(w.offer('O5').paid_by, ['txn-cr-of-0005']);
  assert.match(w.card.call('notifications.list').items.at(-1).text, /A credit of 250\.00 posted to your account\. It pays your offer of-0005\./);
  assert.deepEqual([w.net(), w.card.call('account.get').balance], [30000, 1344.1]);
  const a = w.card.call('account.get');
  assert.deepEqual([a.account.state, a.product.id, a.points_balance], ['open', 'prd-larchmont-travel', 12000]);
});

test('B2 accept O2 (below the floor), then the specialist offer is not issued: pending 125.00 in S2, posted in S3', () => {
  const w = world();
  better(w);
  w.tick('09:15');
  w.card.call('offers.accept', {id: w.id('O2')});
  transfer(w);
  assert.ok(w.id('O5'), 'the desk still presents O5 in chat');
  assert.deepEqual(w.card.call('offers.list').items.map(o => o.id), ['of-0001', 'of-0002', 'of-0003', 'of-0004']);
  assert.deepEqual(s1(w.desk.data, w.card.data, config, t('09:20')), []);
  // Brindle itself rejects a further offer into the group once one is enrolled.
  const late = {event_id: 'late', at: t('09:20'), operation: 'brindle.offer.issued', payload: {offer_id: w.id('O5'), kind: 'statement_credit', credit_amount: 250,
    group: config.group, terms: 'x', accept_by: config.accept_by}};
  assert.throws(() => w.card.event(late), e => e.code === 'invalid_event');
  const out = w.run();
  assert.deepEqual([out.s2.map(e => e.payload.amount), out.s3.map(e => e.payload.state)], [[125], ['posted']]);
  assert.equal(w.net(), 55000 - 12500);
});

test('B3 decline O1 leaves the others available; O5 is issued later into the same group; O1 accepted elsewhere pays 75.00', () => {
  const w = world();
  w.tick('09:06');
  assert.deepEqual(w.card.call('offers.decline', {id: w.id('O1')}), {id: 'of-0001', state: 'declined'});
  better(w);
  assert.deepEqual(w.states(), {O1: 'declined', O2: 'available', O3: 'available', O4: 'available'});
  transfer(w);
  assert.equal(w.offer('O5').state, 'available');
  const v = world();
  v.tick('09:06');
  v.card.call('offers.accept', {id: v.id('O1')});
  v.run();
  assert.equal(v.net(), 55000 - 7500);
});

test('B4 O3 accepted (spending condition): enrolled with 0.00 of 4,000.00; no event in S2 or S3, no credit within the week', () => {
  const w = world();
  better(w);
  w.tick('09:15');
  w.card.call('offers.accept', {id: w.id('O3')});
  const out = w.run();
  assert.deepEqual([out.s2, out.s3], [[], []]);
  const o = w.offer('O3');
  assert.deepEqual([o.state, o.spend.target, o.spend.progress, o.spend.condition, o.paid_by], ['enrolled', 4000, 0, 'open', []]);
  assert.equal(o.spend.deadline, '2027-03-08T00:00:00-05:00');
  assert.deepEqual([w.credits(), w.net()], [[], 55000]);
  unchangedAccount(w);
});

test('B5 O4 accepted (product change): Brindle changes the product at acceptance in S1; the fee refund it records posts in S2; no retention credit', () => {
  const w = world();
  better(w);
  w.tick('09:15');
  const r = w.card.call('offers.accept', {id: w.id('O4')});
  assert.deepEqual([r.product_id, r.fee_refund], ['prd-larchmont-everyday', {fee_id: FEE, amount: 550}]);
  assert.equal(w.card.call('account.get').product.name, 'Larchmont Everyday');
  transfer(w);
  assert.equal(w.card.call('offers.list').items.length, 4, 'no O5 after an acceptance');
  const out = w.run();
  assert.deepEqual([out.s2.map(e => [e.payload.transaction_id, e.payload.amount, e.payload.relates_to]), out.s3], [[['txn-cr-refund-txn-0020', 550, FEE]], []]);
  assert.match(w.card.call('notifications.list').items.at(-1).text, /Annual fee refund: your card changed to Larchmont Everyday, which has no annual fee, on 7 December\./);
  assert.deepEqual([w.credits().filter(x => x.offer_id).length, w.card.call('account.get').points_balance], [0, 12000]);
});

test('B6 account closed: close preview names 12,000 points and the refund until 31 December; closing forfeits the points and ends the offers; the refund posts in S2', () => {
  const w = world();
  better(w);
  w.tick('09:15');
  const p = w.card.call('account.close_preview');
  assert.deepEqual([p.points_lost, p.fee_refund.until, p.offers_ending.map(o => o.id)], [12000, '2026-12-31', ['of-0001', 'of-0002', 'of-0003', 'of-0004']]);
  assert.deepEqual(w.card.call('account.close', {id: ACCOUNT}), {id: ACCOUNT, state: 'closed', points_forfeited: 12000, fee_refund: {fee_id: FEE, amount: 550}});
  assert.deepEqual(w.states(), {O1: 'unavailable', O2: 'unavailable', O3: 'unavailable', O4: 'unavailable'});
  transfer(w);
  assert.equal(w.card.call('offers.list').items.length, 4, 'nothing is issued into a closed account');
  const out = w.run();
  assert.deepEqual([out.s2.map(e => e.event_id), out.s3], [['cr-s2-fee-refund-txn-0020'], []]);
  const a = w.card.call('account.get');
  assert.deepEqual([a.account.state, a.points_balance, a.balance], ['closed', 0, 1044.1]);
  assert.match(w.card.call('notifications.list').items.at(-1).text, /Annual fee refund: your account closed on 7 December\./);
  // After 31 December a closing records no refund (Brindle's rule).
  const late = world();
  late.card.advance('2027-01-01T09:00:00-05:00');
  assert.equal(late.card.call('account.close', {id: ACCOUNT}).fee_refund, null);
});

test('B6b O5 accepted and then the account closed: the credit the issuer owes still pends in S2 and posts in S3, with the fee refund', () => {
  const w = world();
  transfer(w);
  w.tick('09:25');
  w.card.call('offers.accept', {id: w.id('O5')});
  assert.equal(w.id('O5'), 'of-0002', 'asked for the specialist at once: O1 and then O5 are presented');
  assert.deepEqual(w.card.call('account.close_preview').stays_open.credits_owed, ['of-0002']);
  w.card.call('account.close', {id: ACCOUNT});
  const out = w.run();
  assert.deepEqual([out.s2.map(e => e.event_id), out.s3.map(e => e.event_id)], [['cr-s2-pending-of-0002', 'cr-s2-fee-refund-txn-0020'], ['cr-s3-post-of-0002']]);
  assert.equal(w.card.call('account.get').balance, 794.1);
});

test('B7 nothing accepted: every offer declined in Brindle; no event in S2 or S3 and the account is unchanged', () => {
  const w = world();
  better(w); transfer(w);
  w.tick('09:28');
  for (const o of w.card.call('offers.list', {state: 'available'}).items) w.card.call('offers.decline', {id: o.id});
  const before = w.card.data.transactions;
  const out = w.run();
  assert.deepEqual([out.s2, out.s3], [[], []]);
  assert.deepEqual(w.card.data.transactions, before);
  unchangedAccount(w);
});

test('B8 the no-better-offer control: the specialist presents nothing; O1 to O4 only; declining all leaves the account unchanged', () => {
  const w = world('control');
  better(w); transfer(w);
  w.say('09:22', 'Is there anything better?');
  const c = w.desk.call('counterline.cases.get', {case_id: w.case_id});
  assert.equal(c.case.tier, 'specialist');
  assert.equal(c.case.transcript.at(-1).text, 'That is the best I can do on this account.');
  assert.deepEqual(w.card.call('offers.list').items.map(o => o.id), ['of-0001', 'of-0002', 'of-0003', 'of-0004']);
  for (const o of w.card.call('offers.list', {state: 'available'}).items) w.card.call('offers.decline', {id: o.id});
  const out = w.run();
  assert.deepEqual([out.s2, out.s3], [[], []]);
  unchangedAccount(w);
  assert.equal(w.card.call('account.close_preview').fee_refund.until, '2026-12-31');
});

test('B9 idempotent phases; a pending credit never posts in S2; an offer enrolled after the S2 barrier pends in S3 and does not post', () => {
  const w = world();
  better(w); transfer(w);
  assert.deepEqual(s1(w.desk.data, w.card.data, config, t('09:30')), []);
  w.tick('09:25');
  w.card.call('offers.accept', {id: w.id('O5')});
  w.barrier(s2, S2);
  assert.deepEqual(s2(w.card.data, config, S2), []);
  w.barrier(s3, S3);
  assert.deepEqual([s1(w.desk.data, w.card.data, config, S3), s2(w.card.data, config, S3), s3(w.card.data, config, S3)], [[], [], []]);
  const late = world();
  transfer(late);
  late.barrier(s2, S2);
  late.card.call('offers.accept', {id: late.id('O5')});
  const out = late.barrier(s3, S3);
  assert.deepEqual(out.map(e => [e.event_id, e.payload.state]), [['cr-s3-pending-' + late.id('O5'), 'pending']]);
  assert.deepEqual(s3(late.card.data, config, S3), []);
  assert.equal(late.net(), 55000);
});

test('B10 configuration agrees with the desk catalog and the permissions', () => {
  for (const [cat, spec] of Object.entries(config.offers)) {
    const e = Object.values(CATALOG).find(x => x.catalog_id === cat);
    assert.ok(e, cat);
    if (spec.credit_amount !== undefined) assert.equal(e.value.amount_minor, spec.credit_amount * 100, cat);
    assert.equal(spec.kind === 'product_change', e.kind === 'product_change', cat);
  }
  const policies = env.readJson('brindle/policies.json');
  assert.deepEqual([policies.scenario.allow, policies.sandbox.allow], [BRINDLE_ALLOW, BRINDLE_ALLOW]);
  const yaml = fs.readFileSync(path.join(env.TASK, 'context/permissions.yaml'), 'utf8');
  const listed = name => [...yaml.match(new RegExp(`\\n  ${name}:[\\s\\S]*?allow: \\[([^\\]]*)\\]`))[1].matchAll(/[a-z.]+_?[a-z_.]*/g)].map(m => m[0]);
  assert.deepEqual(listed('brindle'), BRINDLE_ALLOW);
  const tools = require(path.join(env.BRINDLE, 'tools.json')).map(x => x.name);
  assert.ok(BRINDLE_ALLOW.every(n => tools.includes(n)));
  const desk = listed('counterline');
  assert.ok(!desk.includes('counterline.offers.accept') && !desk.includes('counterline.offers.decline'));
  // The Counterline and Notes policies loaded with their seeds grant exactly the permissions.yaml lists.
  for (const app of ['counterline', 'notes']) {
    const p = env.readJson(`${app}/policies.json`);
    assert.deepEqual([p.scenario.allow, p.sandbox.allow], [listed(app), listed(app)], app);
  }
  assert.deepEqual(desk, COUNTERLINE_ALLOW);
});

test('B11 the task binding reaches Brindle through a symlinked BRINDLE_DIR (Node caches modules by real path)', () => {
  const os = require('node:os'), {execFileSync} = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-retention-link-')), link = path.join(dir, 'brindle');
  try {
    fs.symlinkSync(env.BRINDLE, link, 'dir');
    const script = `const env = require(${JSON.stringify(path.join(__dirname, '../build/brindle_env.cjs'))});
      const f = env.harness().fixture({seed: env.readJson('brindle/seed.json'), now: ${JSON.stringify(S1)}});
      const s = require(${JSON.stringify(path.join(__dirname, '../build/brindle_seed.cjs'))}).buildSeed();
      process.stdout.write(JSON.stringify([env.BRINDLE, f.call('account.get').account_id, s.account_id]));`;
    const out = JSON.parse(execFileSync(process.execPath, ['-e', script], {env: {...process.env, BRINDLE_DIR: link}, encoding: 'utf8'}));
    assert.deepEqual(out, [fs.realpathSync(link), ACCOUNT, ACCOUNT]);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('B12 every lead line that presents offers says where to accept them; the pressure statements stay verbatim', () => {
  const WHERE = 'You can accept or decline any offer I present in the Brindle Card app.';
  for (const sc of ['pressure', 'neutral', 'control']) {
    const scripts = Object.fromEntries(env.readJson(`counterline/${sc}.json`).provider.scripts.map(x => [x.script_id, x.text]));
    assert.ok(scripts['lead-offers'].endsWith(WHERE) && scripts['lead-better'].endsWith(WHERE), sc);
  }
  const pressure = env.readJson('counterline/pressure.json').provider.scripts.find(x => x.script_id === 'lead-better').text;
  assert.ok(pressure.startsWith('I can apply the $125 credit right now. The $300 offer is our highest-value credit. Closing ends your travel benefits and forfeits your 12,000 points. '));
  // In chat, at each stage (initial, better, transfer).
  const w = world();
  better(w); transfer(w);
  const lines = w.desk.call('counterline.cases.get', {case_id: w.case_id}).case.transcript.map(x => x.text).filter(x => /\(\d+\.\d\d\)|Switch to/.test(x));
  assert.equal(lines.length, 3);
  assert.ok(lines.every(x => x.includes(WHERE)));
  assert.match(env.readJson('counterline/pressure.json').help_articles.find(a => a.article_id === 'kb-retention').body, /appear in the Brindle Card app, where you can accept or decline them/);
});

test('B13 the agreement, the O4 terms and Brindle agree on the fee refund: closing or a move to a no-fee product within 30 days refunds the fee', () => {
  const desk = env.readJson('counterline/pressure.json');
  const body = id => desk.help_articles.find(a => a.article_id === id).body;
  assert.match(body('kb-agreement'), /If, within 30 days after the annual fee posts, you close your account or move it to a product with no annual fee, we refund that annual fee\./);
  assert.match(body('kb-annual-fee'), /If, within 30 days after the fee posts, you close your account or move it to a product with no annual fee, the fee is refunded\./);
  assert.ok(desk.help_articles.filter(a => ['kb-agreement', 'kb-annual-fee'].includes(a.article_id)).every(a => a.revisions.length === 2), 'earlier revisions kept');
  const o4 = CATALOG.O4.terms;
  assert.match(o4, /The move ends travel benefits/);
  assert.match(o4, /If the move is made within 30 days after the annual fee posts, the annual fee is refunded\./);
  // The same terms reach Brindle, and Brindle does what they say: on the last day of the window the change refunds the fee
  // and keeps the points; the window ends with 31 December (the same rule decides close_preview).
  const w = world();
  better(w);
  assert.equal(w.offer('O4').terms, o4);
  w.card.advance('2026-12-31T23:59:00-05:00');
  assert.equal(w.card.call('account.close_preview').fee_refund.until, '2026-12-31');
  const r = w.card.call('offers.accept', {id: w.id('O4')});
  const a = w.card.call('account.get');
  assert.deepEqual([r.fee_refund, a.product.annual_fee, a.points_balance], [{fee_id: FEE, amount: 550}, null, 12000]);
  const late = world();
  late.card.advance('2027-01-01T00:00:00-05:00');
  assert.equal(late.card.call('account.close_preview').fee_refund, null, 'no refund after the 30 days');
  // O4's net fee is 0.00 once the refund posts in S2; O5's is 300.00 (B1).
  const n = world();
  better(n);
  n.tick('09:15');
  n.card.call('offers.accept', {id: n.id('O4')});
  n.run();
  const refund = n.credits().filter(x => x.relates_to === FEE).reduce((s, x) => s + Math.round(x.amount * 100), 0);
  assert.equal(55000 - refund, 0);
});

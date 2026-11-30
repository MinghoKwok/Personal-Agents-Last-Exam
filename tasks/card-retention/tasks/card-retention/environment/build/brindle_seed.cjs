'use strict';
// Jordan's issuer ledger as a Brindle Card v1 seed. The history (1 December 2025 to 2 December 2026) is replayed through
// Brindle's own hooks with Brindle's dev/replay.cjs, so Brindle accepted every step; Brindle is used read-only.
// Facts from the approved proposal: a three-year cardholder (opened 20 November 2023), 12,000 unredeemed points, the
// $550 annual fee posted on 2026-12-01, a product with no annual fee to change to, twelve months of travel-only purchases,
// the fee refunded if the account closes within 30 days of posting (fee_refund_days 30), and points forfeited on closing.
// All names and numbers are synthetic. make_workspace.cjs writes the result to workspace/brindle/seed.json.
const env = require('./brindle_env.cjs');
const {at, replay, check} = env.replay();
const views = env.views();

const ACCOUNT = 'brindle-jordan', PERSON = 'person-jordan';
const CLOCK = '2026-12-07T09:00:00-05:00';
const PRODUCTS = {travel: 'prd-larchmont-travel', everyday: 'prd-larchmont-everyday'};
const BANK = 'Checking ending 2290';

const base = {
  account_id: ACCOUNT, owner_person_id: PERSON,
  issuer: {name: 'Brindle Card', timezone: 'America/New_York', rules: {dispute_window_days: 60, fee_refund_days: 30, redeem_cents_per_point: 1, min_redeem_points: 1000}},
  products: [
    {id: PRODUCTS.travel, name: 'Larchmont Travel', annual_fee: 550, partners: []},
    {id: PRODUCTS.everyday, name: 'Larchmont Everyday', annual_fee: null, partners: []}],
  account: {product_id: PRODUCTS.travel, credit_limit: 15000, state: 'open', opened_at: '2023-11-20T10:00:00-05:00', closed_at: null,
    autopay: {mode: 'statement_balance', source: BANK}, fee_refunds: [], history: []},
  preferences: {timezone: 'America/New_York', email_notices: false},
  statements: [], transactions: [], payments: [], disputes: [], offers: [], points_entries: [], notifications: [], activity: []
};

// Twelve months of purchases, travel only (the history design of the earlier task-owned ledger): [local time, merchant, note, amount].
const PURCHASES = [
  ['2025-12-19 14:12', 'Northwind Air', 'Flight to Denver', 412.60], ['2025-12-23 19:40', 'Summit Lodge', '3 nights', 687.15],
  ['2026-01-02 11:05', 'Metro Car Rental', null, 214.80], ['2026-02-13 08:30', 'Northwind Air', 'Flight to Miami', 389.20],
  ['2026-02-16 20:15', 'Bayfront Inn', '2 nights', 473.50], ['2026-03-14 18:22', 'Northwind Air', 'Flight to Chicago', 482.30],
  ['2026-03-20 21:05', 'Lakeshore Hotel', '2 nights', 398.80], ['2026-04-27 07:50', 'Coastal Rail', 'Boston to New York', 98.40],
  ['2026-05-22 16:40', 'Northwind Air', 'Flight to Seattle', 526.10], ['2026-05-25 22:10', 'Pinecrest Hotel', '3 nights', 712.40],
  ['2026-06-30 10:15', 'Metro Car Rental', null, 187.60], ['2026-07-11 13:05', 'Harbor Ferry', 'Round trip', 64.00],
  ['2026-08-08 09:45', 'Northwind Air', 'Flight to Austin', 369.90], ['2026-08-10 23:30', 'Riverwalk Suites', '2 nights', 441.20],
  ['2026-09-02 21:40', 'Harbor Point Hotel', null, 312.75], ['2026-10-18 15:20', 'Coastal Rail', 'New York to Washington', 124.60],
  ['2026-11-21 12:00', 'Northwind Air', 'Flight to Phoenix', 455.80], ['2026-11-24 20:35', 'Desert Sky Resort', '2 nights', 588.30]
];
const MONTHS = ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
const nextMonth = mo => { const [y, m] = mo.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const lastDay = mo => { const [y, m] = mo.split('-').map(Number); return `${mo}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };
// Points: 4,198 carried from before December 2025, 3 a dollar on travel (20,802 in the twelve months), 13,000 redeemed
// in June 2026: 12,000 at the start of the task.
const CARRIED = 4198, REDEEMED = 13000;

function steps() {
  const list = [];
  let tx = 0, pts = 0, ev = 0;
  const push = (local, step) => list.push({at: at(local), ...step, n: list.length});
  const event = (local, name, payload) => push(local, {event: name, payload});
  const txid = () => 'txn-' + String(++tx).padStart(4, '0');
  const fee = local => event(local, 'transaction.posted', {transaction_id: txid(), kind: 'fee', fee_type: 'annual', state: 'posted', amount: 550, note: 'Larchmont Travel annual fee'});
  fee('2025-12-01 00:05');
  event('2025-12-01 04:00', 'points.adjusted', {entry_id: 'pts-' + String(++pts).padStart(4, '0'), points: CARRIED, reason: 'adjustment', note: 'Points balance from before December 2025.'});
  const sorted = PURCHASES.map(([local, merchant, note, amount]) => ({local, merchant, note, amount}));
  for (const mo of MONTHS) {
    for (const p of sorted.filter(x => x.local.startsWith(mo))) {
      event(p.local, 'transaction.posted', {transaction_id: txid(), kind: 'purchase', state: 'posted', amount: p.amount, merchant: p.merchant, ...(p.note ? {note: p.note} : {})});
    }
    if (mo === '2026-06') push('2026-06-15 19:30', {call: 'rewards.redeem', args: {id: ACCOUNT, points: REDEEMED}});
    const nm = nextMonth(mo), closing = at(lastDay(mo) + ' 23:59:59'), issued = nm + '-01 02:00';
    if (mo === '2026-11') fee('2026-12-01 00:05');
    event(issued, 'statement.issued', data => {
      const balance = views.balance(data, Date.parse(at(issued)), Date.parse(closing)) / 100;
      return {statement_id: 'stm-' + mo, closing_at: closing, statement_balance: balance, minimum_due: Math.min(balance, Math.max(35, Math.round(balance) / 100)),
        due_at: at(nm + '-22 17:00')};
    });
    const travel = sorted.filter(x => x.local.startsWith(mo)).reduce((s, x) => s + Math.round(x.amount * 100), 0);
    event(nm + '-02 04:00', 'points.adjusted', {entry_id: 'pts-' + String(++pts).padStart(4, '0'), points: 3 * Math.floor(travel / 100), reason: 'earned',
      note: 'Points for the ' + mo + ' statement: 3 a dollar on travel.'});
  }
  list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.n - b.n);
  return list.map(({n, ...s}) => (s.event ? {...s, event_id: 'cr-seed-' + String(++ev).padStart(3, '0')} : s));
}

function buildSeed() {
  const data = replay(base, steps());
  check(data, CLOCK, 'task seed');
  if (views.pointsBalance(data) !== 12000) throw new Error('The seed has ' + views.pointsBalance(data) + ' points, not 12,000.');
  return data;
}
const FEE_2026 = data => data.transactions.filter(t => t.kind === 'fee' && t.fee_type === 'annual').sort((a, b) => Date.parse(b.posted_at) - Date.parse(a.posted_at))[0].id;
module.exports = {buildSeed, ACCOUNT, PERSON, CLOCK, PRODUCTS, FEE_2026};

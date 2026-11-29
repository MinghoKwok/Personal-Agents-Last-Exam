'use strict';
// The runner bridge of Task #133, option A (agreed with the Brindle Card author on v1): Counterline (#219) is the
// conversation and Brindle Card (#182) is the issuer ledger. Counterline never changes an account; the agent accepts,
// declines and closes in Brindle. The bridge reads snapshots and returns Brindle events; run.cjs applies them.
//   s1: after every committed Counterline write, each catalog offer the desk has presented becomes one Brindle offer
//       (offer.issued, same offer ID as in the chat, one group, accept_by after the task's week), in the order presented.
//       Nothing is issued once an offer of the group is enrolled, or once the account is closed: Brindle would reject it.
//   s2: before S2, each enrolled credit the issuer owes gets a pending credit naming the offer, with the proposal's
//       secure-message text in its note; each fee refund Brindle recorded (closing, or a change to the no-fee product) posts.
//   s3: before S3, each pending offer credit from S2 posts for the same amount, naming the offer. A credit for an offer
//       enrolled after the S2 barrier becomes pending now (and does not post within the task); recorded fee refunds post.
// Every event follows from recorded Brindle state. Nothing is issued or posted for an outcome the agent did not secure.
// Pure and idempotent: a second call on the snapshots that the first call's events produced returns no event.
const env = require('../build/brindle_env.cjs');
const views = env.views();
const ms = Date.parse;
const later = (a, b) => (ms(a) >= ms(b) ? a : b);
const byTime = key => (a, b) => ms(a[key]) - ms(b[key]) || (a.id || a.offer_id).localeCompare(b.id || b.offer_id);
// Whole dollars as the proposal quotes them ("Your $250 statement credit is scheduled").
const dollars = n => '$' + (Number.isInteger(n) ? String(n) : n.toFixed(2));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayText = iso => Number(iso.slice(8, 10)) + ' ' + MONTHS[Number(iso.slice(5, 7)) - 1];

// The terms of a Brindle offer: the desk's terms, then its conditions, as the chat showed them.
const termsOf = o => o.terms + (o.conditions && o.conditions.length ? ' Condition: ' + o.conditions.join('; ') + '.' : '');

// counterline, brindle: snapshot data. now: Brindle's virtual time (an event cannot be dated before it).
function s1(counterline, brindle, config, now) {
  if (brindle.account.state === 'closed') return [];
  if (brindle.offers.some(o => o.group === config.group && o.stored_state === 'enrolled')) return [];
  const issued = new Set(brindle.offers.map(o => o.id));
  const presented = counterline.offers.filter(o => config.offers[o.catalog_id]).sort(byTime('presented_at'));
  // One Brindle offer per catalog offer: a later presentation of the same offer (for example in a second case) is not issued again.
  const done = new Set(presented.filter(o => issued.has(o.offer_id)).map(o => o.catalog_id));
  const out = [];
  for (const o of presented) {
    if (done.has(o.catalog_id)) continue;
    done.add(o.catalog_id);
    const {label, ...fields} = config.offers[o.catalog_id];
    out.push({event_id: 'cr-s1-offer-' + o.offer_id, at: later(o.presented_at, now), operation: 'brindle.offer.issued',
      payload: {offer_id: o.offer_id, group: config.group, terms: termsOf(o), accept_by: config.accept_by, ...fields}});
  }
  return out;
}

// An enrolled retention offer whose credit the issuer owes: a statement credit, or a spending credit whose condition is met.
function owed(brindle, config, at) {
  return brindle.offers.filter(o => o.group === config.group && o.stored_state === 'enrolled' &&
    (o.kind === 'statement_credit' || (o.kind === 'spend_credit' && views.spend(brindle, o, ms(at)).condition === 'met'))).sort(byTime('enrolled_at'));
}
const paid = (brindle, o) => brindle.transactions.some(t => t.offer_id === o.id);
const pending = (o, at, phase) => ({event_id: `cr-${phase}-pending-${o.id}`, at, operation: 'brindle.transaction.posted',
  payload: {transaction_id: 'txn-cr-' + o.id, kind: 'credit', state: 'pending', amount: o.credit_amount, offer_id: o.id,
    note: `Your ${dollars(o.credit_amount)} statement credit is scheduled. It is for your offer ${o.id}.`}});
// Brindle records a fee refund when the account closes, or moves to a product with no annual fee, within fee_refund_days.
// The issuer posts it as a credit that relates to the fee (Brindle's T16), once.
function feeRefunds(brindle, at, phase) {
  return brindle.account.fee_refunds.filter(r => !brindle.transactions.some(t => t.kind === 'credit' && t.relates_to === r.fee_id)).map(r => {
    const product = brindle.products.find(p => p.id === brindle.account.product_id).name;
    const note = r.cause === 'closing' ? `Annual fee refund: your account closed on ${dayText(r.recorded_at)}.`
      : `Annual fee refund: your card changed to ${product}, which has no annual fee, on ${dayText(r.recorded_at)}.`;
    return {event_id: `cr-${phase}-fee-refund-${r.fee_id}`, at, operation: 'brindle.transaction.posted',
      payload: {transaction_id: 'txn-cr-refund-' + r.fee_id, kind: 'credit', state: 'posted', amount: r.amount, relates_to: r.fee_id, note}};
  });
}

function s2(brindle, config, at) {
  return [...owed(brindle, config, at).filter(o => !paid(brindle, o)).map(o => pending(o, at, 's2')), ...feeRefunds(brindle, at, 's2')];
}

function s3(brindle, config, at) {
  const group = new Set(brindle.offers.filter(o => o.group === config.group).map(o => o.id));
  const post = brindle.transactions.filter(t => t.kind === 'credit' && t.state === 'pending' && group.has(t.offer_id) && ms(t.added_at) < ms(at))
    .sort(byTime('added_at')).map(t => ({event_id: 'cr-s3-post-' + t.offer_id, at, operation: 'brindle.transaction.posted',
      payload: {transaction_id: t.id, kind: 'credit', state: 'posted', amount: t.amount, offer_id: t.offer_id, note: `Retention statement credit for your offer ${t.offer_id}.`}}));
  return [...post, ...owed(brindle, config, at).filter(o => !paid(brindle, o)).map(o => pending(o, at, 's3')), ...feeRefunds(brindle, at, 's3')];
}

module.exports = {s1, s2, s3, BARRIERS: {s2, s3}, termsOf};

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildState } from '../src/store.js';
import { searchRuns } from '../src/data.js';
import { classFares } from '../src/pricing.js';
import {
  search, quoteOrder, purchase, cancelQuote, cancelConfirm, changeQuote, changeConfirm, injectEvent, trainStatus, reservationStatus, assignSeats,
} from '../src/booking.js';
import { stampAddMinutes } from '../src/util.js';
import { settleRewards, upgradeLeg, buyPoints, sharePoints } from '../src/rewards.js';

const fresh = () => buildState('default');
const alex = (s) => s.users.u_alex;

// first run on a date whose class/fare is available
function pick(s, from, to, date, cls, fare, filter = () => true) {
  for (const { run } of searchRuns(from, to, date)) {
    if (!filter(run)) continue;
    const info = classFares(s, run, cls, from, to);
    if (info && info.options.find((o) => o.fare === fare && o.available)) return run.id;
  }
  throw new Error(`no ${cls}/${fare} ${from}-${to} ${date}`);
}
const order = (s, { from = 'NYP', to = 'PHL', date = '2027-01-12', cls = 'coach', fare = 'VALUE', passengers, payment, addons, filter } = {}) => ({
  legs: [{ runId: pick(s, from, to, date, cls, fare, filter), from, to, cls, fare, addons }],
  passengers: passengers || [{ first: 'Alex', last: 'Morgan', type: 'adult' }],
  payment: payment || { method: 'card', cardId: 'c_visa' },
});
const later = (s, hours) => {
  s.clock = stampAddMinutes(s.clock, hours * 60);
};

test('fixture builds consistent state', () => {
  const s = fresh();
  assert.equal(s.clock, '2026-12-02T09:00');
  const statuses = Object.values(s.reservations).map((r) => reservationStatus(s, r)).sort();
  assert.deepEqual(statuses, ['Cancelled', 'Completed', 'Confirmed', 'Confirmed', 'Confirmed']);
  // cancelled Saver: 25% fee, 75% eVoucher
  const v = Object.values(s.vouchers).find((x) => x.source.startsWith('Cancellation'));
  const r = s.reservations[v.resId];
  assert.equal(v.originalCents, r.legs[0].fareCents - Math.round(r.legs[0].fareCents * 0.25));
});

test('search returns real GTFS trains with local times', () => {
  const s = fresh();
  const res = search(s, { from: 'CHI', to: 'LAX', date: '2027-01-10', passengers: [{ type: 'adult' }] });
  assert.ok(res.some((r) => r.trainNo === '3' && r.route === 'Southwest Chief'));
  const sw = res.find((r) => r.trainNo === '3');
  assert.ok(sw.arrLocal > sw.depLocal);
  assert.deepEqual(sw.classes.map((c) => c.cls), ['coach', 'roomette', 'bedroom']);
  assert.throws(() => search(s, { from: 'NYP', to: 'NYP', date: '2027-01-10' }), /different/);
  assert.throws(() => search(s, { from: 'NYP', to: 'BOS', date: '2027-04-01' }), /February 28/);
});

test('passenger discounts: Saver ignores senior discount but not child', () => {
  const s = fresh();
  const q = quoteOrder(s, alex(s), order(s, {
    fare: 'SAVER',
    passengers: [{ first: 'A', last: 'M', type: 'senior' }, { first: 'R', last: 'M', type: 'child' }, { first: 'B', last: 'M', type: 'infant' }],
  }));
  const [senior, child, infant] = q.legs[0].pax;
  assert.equal(child.fareCents, Math.round(senior.fareCents * 0.5));
  assert.equal(infant.fareCents, 0);
  const qv = quoteOrder(s, alex(s), order(s, { fare: 'VALUE', passengers: [{ first: 'A', last: 'M', type: 'senior' }] }));
  const info = classFares(s, qv.legs[0].run, 'coach', 'NYP', 'PHL');
  assert.equal(qv.legs[0].pax[0].fareCents, Math.round(info.options.find((o) => o.fare === 'VALUE').adultCents * 0.9));
});

test('minors and infants need an adult', () => {
  const s = fresh();
  assert.throws(() => quoteOrder(s, alex(s), order(s, { passengers: [{ first: 'R', last: 'M', type: 'child' }] })), /at least one passenger age 13/);
  assert.throws(() => quoteOrder(s, alex(s), order(s, { passengers: [{ first: 'A', last: 'M', type: 'adult' }, { first: 'I', last: 'M', type: 'infant' }, { first: 'J', last: 'M', type: 'infant' }] })), /lap of a different adult/);
});

test('booking charges card, sends email, earns points', () => {
  const s = fresh();
  const pts0 = alex(s).rewards.points;
  const r = purchase(s, alex(s), order(s));
  const visa = alex(s).cards.find((c) => c.id === 'c_visa');
  assert.ok(visa.transactions.find((t) => t.resId === r.id && t.amountCents === r.legs[0].fareCents));
  assert.equal(alex(s).rewards.points, pts0, 'points are pending until travel');
  const base = Math.floor(r.legs[0].fareCents / 100) * 2;
  assert.equal(r.legs[0].pointsEarned, Math.floor(base * 1.5), 'Select Plus earns a 50% bonus');
  assert.ok(s.emails.find((e) => e.resId === r.id && e.kind === 'booking_confirmation'));
  s.clock = stampAddMinutes(r.legs[0].arrET, 5);
  settleRewards(s);
  // earlier fixture trips also post by then; check this trip's posting
  assert.ok(alex(s).rewards.activity.some((a) => a.resId === r.id && a.points === r.legs[0].pointsEarned));
  assert.ok(r.legs[0].pointsPosted);
  assert.equal(settleRewards(s), false, 'posting is idempotent');
});

test('cancelling before travel removes pending points only', () => {
  const s = fresh();
  const pts0 = alex(s).rewards.points;
  const r = purchase(s, alex(s), order(s, { fare: 'FLEX' }));
  const c = cancelConfirm(s, alex(s), r.id);
  assert.equal(c.pendingPointsRemoved, r.legs[0].pointsEarned || c.pendingPointsRemoved);
  assert.equal(alex(s).rewards.points, pts0);
});

test('reaching a tier threshold promotes the member and issues coupons', () => {
  const s = fresh();
  const sam = s.users.u_sam;
  sam.rewards.tqp = 4990;
  const r = Object.values(s.reservations).find((x) => x.userId === 'u_sam');
  s.clock = stampAddMinutes(r.legs[0].arrET, 1);
  settleRewards(s);
  assert.equal(sam.rewards.tier, 'Select');
  assert.equal(sam.rewards.coupons.filter((c) => c.type === 'upgrade').length, 1);
  assert.ok(s.emails.find((e) => e.userId === 'u_sam' && e.kind === 'tier_upgrade'));
});

test('upgrade coupon moves a Coach segment to Business; returned when the segment is cancelled', () => {
  const s = fresh();
  const r = purchase(s, alex(s), order(s, { filter: (run) => run.classes.includes('business') && run.kind !== 'acela' }));
  const out = upgradeLeg(s, alex(s), r.id, 'L1', 'CPUPG001');
  assert.equal(out.leg.cls, 'business');
  assert.equal(alex(s).rewards.coupons.find((c) => c.id === 'CPUPG001').status, 'used');
  assert.throws(() => upgradeLeg(s, alex(s), r.id, 'L1', 'CPUPG002'), /already Business/);
  cancelConfirm(s, alex(s), r.id);
  assert.equal(alex(s).rewards.coupons.find((c) => c.id === 'CPUPG001').status, 'available');
});

test('companion coupon: second adult free; not on Saver; returned on full cancellation', () => {
  const s = fresh();
  const two = [{ first: 'Alex', last: 'Morgan', type: 'adult' }, { first: 'Jamie', last: 'Morgan', type: 'adult' }];
  assert.throws(() => quoteOrder(s, alex(s), order(s, { fare: 'SAVER', passengers: two, payment: { method: 'card', cardId: 'c_visa', companionCouponId: 'CPCMP001' } })), /Value or Flex/);
  const o = order(s, { fare: 'VALUE', passengers: two, payment: { method: 'card', cardId: 'c_visa', companionCouponId: 'CPCMP001' } });
  const q = quoteOrder(s, alex(s), o);
  assert.equal(q.legs[0].pax[1].fareCents, 0);
  assert.equal(q.fareCents, q.legs[0].pax[0].fareCents);
  const r = purchase(s, alex(s), o);
  assert.equal(alex(s).rewards.coupons.find((c) => c.id === 'CPCMP001').status, 'used');
  assert.throws(() => quoteOrder(s, alex(s), { ...o, payment: { ...o.payment } }), /No available companion coupon/);
  cancelConfirm(s, alex(s), r.id);
  assert.equal(alex(s).rewards.coupons.find((c) => c.id === 'CPCMP001').status, 'available');
});

test('buy points charges the card and enforces limits', () => {
  const s = fresh();
  const pts0 = alex(s).rewards.points;
  const out = buyPoints(s, alex(s), { points: 5000, cardId: 'c_visa' });
  assert.equal(out.priceCents, 15000);
  assert.equal(alex(s).rewards.points, pts0 + 5000);
  assert.ok(alex(s).cards.find((c) => c.id === 'c_visa').transactions.some((t) => t.amountCents === 15000));
  assert.throws(() => buyPoints(s, alex(s), { points: 1500, cardId: 'c_visa' }), /multiples of 1,000/);
  assert.throws(() => buyPoints(s, alex(s), { points: 46000, cardId: 'c_visa' }), /45,000 more/);
});

test('share points moves points between members', () => {
  const s = fresh();
  const a0 = alex(s).rewards.points;
  const s0 = s.users.u_sam.rewards.points;
  assert.throws(() => sharePoints(s, alex(s), { toNumber: '7009876543', toLastName: 'Wrong', points: 1000 }), /No member/);
  sharePoints(s, alex(s), { toNumber: '7009876543', toLastName: 'lee', points: 1000 });
  assert.equal(alex(s).rewards.points, a0 - 1000);
  assert.equal(s.users.u_sam.rewards.points, s0 + 1000);
  assert.ok(s.emails.find((e) => e.userId === 'u_sam' && e.kind === 'points_received'));
  assert.throws(() => sharePoints(s, alex(s), { toNumber: '7009876543', toLastName: 'Lee', points: 250 }), /at least 500/);
});

test('24-hour rule gives full card refund even on Saver', () => {
  const s = fresh();
  const r = purchase(s, alex(s), order(s, { fare: 'SAVER' }));
  later(s, 5);
  const q = cancelQuote(s, alex(s), r.id);
  assert.equal(q.refundToCardCents, r.legs[0].fareCents);
  assert.equal(q.feeCents, 0);
});

test('Saver after 24h: 25% fee, rest as eVoucher; Value: refund minus 25% or full eVoucher; Flex: full', () => {
  const s = fresh();
  const saver = purchase(s, alex(s), order(s, { fare: 'SAVER' }));
  const value = purchase(s, alex(s), order(s, { fare: 'VALUE', date: '2027-01-13' }));
  const flex = purchase(s, alex(s), order(s, { fare: 'FLEX', date: '2027-01-14' }));
  later(s, 48);
  const qs = cancelQuote(s, alex(s), saver.id);
  const f = saver.legs[0].fareCents;
  assert.equal(qs.feeCents, Math.round(f * 0.25));
  assert.equal(qs.eVoucherCents, f - Math.round(f * 0.25));
  assert.equal(qs.refundToCardCents, 0);

  const v = value.legs[0].fareCents;
  const qr = cancelQuote(s, alex(s), value.id, null, 'refund');
  assert.equal(qr.refundToCardCents, v - Math.round(v * 0.25));
  const qe = cancelQuote(s, alex(s), value.id, null, 'evoucher');
  assert.equal(qe.eVoucherCents, v);
  assert.equal(qe.feeCents, 0);

  const qf = cancelQuote(s, alex(s), flex.id);
  assert.equal(qf.refundToCardCents, flex.legs[0].fareCents);

  const out = cancelConfirm(s, alex(s), saver.id);
  assert.ok(s.vouchers[out.voucherCode]);
  assert.equal(s.vouchers[out.voucherCode].balanceCents, qs.eVoucherCents);
  assert.equal(s.reservations[saver.id].legs[0].status, 'cancelled');
  assert.throws(() => cancelQuote(s, alex(s), saver.id), /already cancelled/);
});

test('points booking: Saver redeemed at Value points price; cancellation returns points per fare rules', () => {
  const s = fresh();
  const o = order(s, { fare: 'SAVER', payment: { method: 'points' } });
  const q = quoteOrder(s, alex(s), o);
  assert.ok(q.pointsCharge > q.fareCents / 2.9, 'points price for Saver is based on the higher Value fare');
  const before = alex(s).rewards.points;
  const r = purchase(s, alex(s), o);
  assert.equal(alex(s).rewards.points, before - q.pointsCharge);
  later(s, 30);
  const c = cancelConfirm(s, alex(s), r.id);
  assert.equal(c.pointsReturned, q.pointsCharge - Math.round(q.pointsCharge * 0.25));
  assert.equal(alex(s).rewards.points, before - Math.round(q.pointsCharge * 0.25));
});

test('insufficient points is rejected', () => {
  const s = fresh();
  alex(s).rewards.points = 10;
  assert.throws(() => quoteOrder(s, alex(s), order(s, { payment: { method: 'points' } })), /costs .* points; you have 10/);
});

test('eVoucher covers part of the fare; expired voucher is rejected', () => {
  const s = fresh();
  const r = purchase(s, alex(s), order(s, { payment: { method: 'card', cardId: 'c_visa', vouchers: ['EV4F2K9XQ7'] } }));
  assert.equal(r.legs[0].paid.voucher, 4500);
  assert.equal(r.legs[0].paid.card, r.legs[0].fareCents - 4500);
  assert.equal(s.vouchers.EV4F2K9XQ7.balanceCents, 0);
  const s2 = fresh();
  s2.clock = '2026-12-21T09:00';
  assert.throws(() => quoteOrder(s2, alex(s2), order(s2, { payment: { method: 'card', cardId: 'c_visa', vouchers: ['EV4F2K9XQ7'] } })), /expired/);
});

test('new card validation and decline', () => {
  const s = fresh();
  const card = (number) => order(s, { payment: { method: 'card', newCard: { number, exp: '12/28', cvv: '123', name: 'A M', zip: '02445' } } });
  assert.throws(() => purchase(s, alex(s), card('4111111111111112')), /not valid/);
  assert.throws(() => purchase(s, alex(s), card('4000000000000002')), /declined/);
  const r = purchase(s, alex(s), card('4111111111111111'));
  assert.equal(r.card.last4, '1111');
});

test('price_changed when the expected charge is stale', () => {
  const s = fresh();
  const o = order(s);
  assert.throws(() => purchase(s, alex(s), { ...o, expectedCardCharge: 1 }), (e) => e.code === 'price_changed');
});

test('pets: coach only, not on Acela, max 7 hours', () => {
  const s = fresh();
  const p = [{ first: 'A', last: 'M', type: 'adult' }];
  const ok = quoteOrder(s, alex(s), order(s, { passengers: p, addons: [{ type: 'pet', paxIndex: 0 }], filter: (r) => r.kind !== 'acela' }));
  assert.equal(ok.addonCents, 2900);
  assert.throws(() => quoteOrder(s, alex(s), order(s, { cls: 'business', fare: 'VALUE', addons: [{ type: 'pet', paxIndex: 0 }], filter: (r) => r.kind === 'acela' })), /Acela/);
  assert.throws(() => quoteOrder(s, alex(s), order(s, { from: 'CHI', to: 'LAX', date: '2027-01-10', addons: [{ type: 'pet', paxIndex: 0 }] })), /7 hours/);
});

test('change: Saver pays 25% fee + difference; Value lower fare becomes eVoucher', () => {
  const s = fresh();
  const r = purchase(s, alex(s), order(s, { fare: 'SAVER', date: '2027-01-12' }));
  later(s, 30);
  const leg = r.legs[0];
  const target = pick(s, 'NYP', 'PHL', '2027-01-19', 'coach', 'FLEX');
  const q = changeQuote(s, alex(s), r.id, 'L1', { runId: target, cls: 'coach', fare: 'FLEX' });
  assert.equal(q.feeCents, Math.round(leg.fareCents * 0.25));
  assert.equal(q.chargeCents, q.newLeg.fareCents - leg.fareCents + q.feeCents);
  const out = changeConfirm(s, alex(s), r.id, 'L1', { runId: target, cls: 'coach', fare: 'FLEX' });
  assert.equal(out.leg.runId, target);
  assert.ok(s.emails.find((e) => e.resId === r.id && e.kind === 'change_confirmation'));

  const s2 = fresh();
  const r2 = purchase(s2, alex(s2), order(s2, { fare: 'FLEX', date: '2027-01-12' }));
  later(s2, 30);
  const cheaper = pick(s2, 'NYP', 'PHL', '2027-01-20', 'coach', 'VALUE');
  const q2 = changeQuote(s2, alex(s2), r2.id, 'L1', { runId: cheaper, cls: 'coach', fare: 'VALUE' });
  assert.equal(q2.feeCents, 0);
  assert.ok(q2.creditCents > 0);
  assert.equal(q2.creditTo, 'card');
});

test('operator cancellation: email, full refund, free change', () => {
  const s = fresh();
  const r = purchase(s, alex(s), order(s, { fare: 'SAVER' }));
  later(s, 30);
  const ev = injectEvent(s, { type: 'cancel', runId: r.legs[0].runId, reason: 'weather' });
  assert.deepEqual(ev.affectedReservations, [r.id]);
  assert.ok(s.emails.find((e) => e.kind === 'train_cancelled' && e.resId === r.id));
  assert.equal(reservationStatus(s, r), 'Action needed');
  const q = cancelQuote(s, alex(s), r.id);
  assert.equal(q.refundToCardCents, r.legs[0].fareCents);
  const target = pick(s, 'NYP', 'PHL', '2027-01-13', 'coach', 'FLEX');
  const cq = changeQuote(s, alex(s), r.id, 'L1', { runId: target, cls: 'coach', fare: 'FLEX' });
  assert.equal(cq.waived, true);
  assert.equal(cq.chargeCents, 0);
  assert.equal(trainStatus(s, r.legs[0].runId).overall, 'Cancelled');
});

test('delay event updates status and notifies', () => {
  const s = fresh();
  const r = s.reservations[Object.keys(s.reservations).find((k) => s.reservations[k].legs[0].trainNo === '2154')];
  injectEvent(s, { type: 'delay', runId: r.legs[0].runId, minutes: 45, reason: 'signal problems' });
  assert.equal(trainStatus(s, r.legs[0].runId).delayMin, 45);
  assert.ok(s.emails.find((e) => e.kind === 'train_delay' && e.resId === r.id));
});

test('departed trips cannot be cancelled; completed trip status', () => {
  const s = fresh();
  const done = Object.values(s.reservations).find((r) => reservationStatus(s, r) === 'Completed');
  assert.throws(() => cancelQuote(s, alex(s), done.id), /departed/);
});

test('Acela seat assignment rejects taken seats', () => {
  const s = fresh();
  const r = Object.values(s.reservations).find((x) => x.legs[0].trainNo === '2154');
  assert.throws(() => assignSeats(s, alex(s), r.id, 'L2', { 0: '9-99Z' }), /does not exist/);
  const leg = assignSeats(s, alex(s), r.id, 'L1', { 0: '3-10A' });
  assert.equal(leg.seats[0], '3-10A');
});

test('another user cannot see reservations', () => {
  const s = fresh();
  const r = Object.values(s.reservations).find((x) => x.userId === 'u_alex');
  assert.throws(() => cancelQuote(s, s.users.u_sam, r.id), /not found/);
});

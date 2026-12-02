// Guest Rewards: tiers, earning (posted after travel), coupons, buying and sharing points.
import { parseRunId } from './data.js';
import { inventory, PAX_TYPES, CLASS_LABEL } from './pricing.js';
import { legState, sendEmail, addPoints, chargeCard, resolveCard, getReservation } from './booking.js';
import { UserError, makeCode, money, addDays } from './util.js';

export const EARN_PER_DOLLAR = 2;
// Tier qualifying points (TQP) are base points earned from travel in the calendar year.
export const TIERS = [
  { name: 'Member', tqp: 0, bonus: 0, coupons: [] },
  { name: 'Select', tqp: 5000, bonus: 0.25, coupons: [{ type: 'upgrade', n: 1 }] },
  { name: 'Select Plus', tqp: 10000, bonus: 0.5, coupons: [{ type: 'upgrade', n: 2 }, { type: 'companion', n: 1 }] },
  { name: 'Select Executive', tqp: 20000, bonus: 1, coupons: [{ type: 'upgrade', n: 4 }, { type: 'companion', n: 1 }] },
];
export const tierOf = (name) => TIERS.find((t) => t.name === name) || TIERS[0];
export const nextTier = (name) => TIERS[TIERS.indexOf(tierOf(name)) + 1] || null;

export const BUY_CENTS_PER_POINT = 3.0;
export const BUY_MIN = 1000;
export const BUY_MAX_PER_YEAR = 50000;
export const SHARE_MIN = 500;
export const SHARE_MAX_PER_YEAR = 50000;
export const COUPON_NOTE = {
  upgrade: 'One-class upgrade from Coach to Business on one trip segment, subject to availability. Not valid on Acela or sleepers. Returned if the segment is changed or cancelled before departure.',
  companion: 'One companion travels free on the same reservation (Value or Flex fares in Coach or Business). Returned if the whole reservation is cancelled before departure.',
};

// Base points (2 per dollar) and bonus-inclusive points for a fare paid by card or eVoucher.
export function earnFor(user, fareCents) {
  const base = Math.floor(fareCents / 100) * EARN_PER_DOLLAR;
  return { base, total: Math.floor(base * (1 + tierOf(user.rewards.tier).bonus)) };
}

function issueCoupons(state, user, tier) {
  const year = state.clock.slice(0, 4);
  for (const c of tier.coupons)
    for (let i = 0; i < c.n; i++)
      user.rewards.coupons.push({ id: 'CP' + makeCode(state, 6), type: c.type, status: 'available', issuedAt: state.clock, expires: `${Number(year) + 1}-12-31`, source: `${tier.name} benefit`, usedOn: null });
}

// Post points for completed travel and promote tiers. Idempotent; called on every request.
export function settleRewards(state) {
  let changed = false;
  for (const res of Object.values(state.reservations)) {
    for (const leg of res.legs) {
      if (leg.status !== 'active' || leg.pointsPosted || !leg.pointsEarned) continue;
      if (legState(state, leg) !== 'completed') continue;
      const user = state.users[res.userId];
      leg.pointsPosted = true;
      addPoints(user, leg.arrET < state.clock ? leg.arrET : state.clock, leg.pointsEarned, `Earned: train ${leg.trainNo} ${leg.from}–${leg.to}`, res.id);
      user.rewards.tqp += leg.pointsBase || 0;
      changed = true;
      let nt = nextTier(user.rewards.tier);
      while (nt && user.rewards.tqp >= nt.tqp) {
        user.rewards.tier = nt.name;
        issueCoupons(state, user, nt);
        sendEmail(state, user, 'tier_upgrade', `Welcome to ${nt.name}!`, `Congratulations, ${user.first}. You reached ${nt.name} with ${user.rewards.tqp.toLocaleString()} tier qualifying points.\nYou now earn ${Math.round(nt.bonus * 100)}% bonus points on travel.${nt.coupons.length ? `\nNew coupons: ${nt.coupons.map((c) => `${c.n} ${c.type}`).join(', ')}.` : ''}`, null);
        nt = nextTier(user.rewards.tier);
      }
    }
  }
  return changed;
}

export function pendingPoints(state, user) {
  let n = 0;
  for (const r of Object.values(state.reservations))
    if (r.userId === user.id) for (const l of r.legs) if (l.status === 'active' && !l.pointsPosted) n += l.pointsEarned || 0;
  return n;
}

const yearTotal = (user, kind) => {
  const y = user.rewards.yearly || {};
  return y[kind] || 0;
};
function bumpYear(state, user, kind, n) {
  const year = state.clock.slice(0, 4);
  if (!user.rewards.yearly || user.rewards.yearly.year !== year) user.rewards.yearly = { year, bought: 0, shared: 0 };
  user.rewards.yearly[kind] += n;
}
function freshYear(state, user) {
  const year = state.clock.slice(0, 4);
  if (!user.rewards.yearly || user.rewards.yearly.year !== year) user.rewards.yearly = { year, bought: 0, shared: 0 };
}

export function buyQuote(state, user, points) {
  freshYear(state, user);
  const n = Number(points);
  if (!Number.isInteger(n) || n < BUY_MIN || n % 1000) throw new UserError(`Buy points in multiples of 1,000 (minimum ${BUY_MIN.toLocaleString()}).`, 'invalid_points');
  const left = BUY_MAX_PER_YEAR - yearTotal(user, 'bought');
  if (n > left) throw new UserError(`You can buy ${left.toLocaleString()} more points this year (limit ${BUY_MAX_PER_YEAR.toLocaleString()}).`, 'limit_reached');
  return { points: n, priceCents: Math.round(n * BUY_CENTS_PER_POINT), remainingThisYear: left };
}

export function buyPoints(state, user, { points, cardId, newCard }) {
  const q = buyQuote(state, user, points);
  const { card, isNew, save } = resolveCard(state, user, { cardId, newCard }, q.priceCents);
  if (isNew && save) user.cards.push(card);
  const ref = 'PB' + makeCode(state, 6);
  chargeCard(state, card, q.priceCents, `AMTRAK GUEST REWARDS POINTS ${ref}`, null);
  addPoints(user, state.clock, q.points, `Purchased points (${ref})`, null);
  bumpYear(state, user, 'bought', q.points);
  sendEmail(state, user, 'points_purchase', `Your Guest Rewards points purchase ${ref}`, `You bought ${q.points.toLocaleString()} points for ${money(q.priceCents)}, charged to ${card.brand} ending ${card.last4}.\nNew balance: ${user.rewards.points.toLocaleString()} points.`, null);
  return { ref, ...q, card: { id: card.id, brand: card.brand, last4: card.last4 }, balance: user.rewards.points };
}

export function sharePoints(state, user, { toNumber, toLastName, points }) {
  freshYear(state, user);
  const n = Number(points);
  if (!Number.isInteger(n) || n < SHARE_MIN || n % 100) throw new UserError(`Share at least ${SHARE_MIN} points, in multiples of 100.`, 'invalid_points');
  const to = Object.values(state.users).find((u) => u.rewards.number === String(toNumber || '').trim());
  if (!to || to.last.toLowerCase() !== String(toLastName || '').trim().toLowerCase()) throw new UserError('No member matches that Guest Rewards number and last name.', 'member_not_found');
  if (to.id === user.id) throw new UserError('You cannot share points with yourself.', 'invalid_recipient');
  if (n > user.rewards.points) throw new UserError(`You have ${user.rewards.points.toLocaleString()} points.`, 'insufficient_points');
  const left = SHARE_MAX_PER_YEAR - yearTotal(user, 'shared');
  if (n > left) throw new UserError(`You can share ${left.toLocaleString()} more points this year.`, 'limit_reached');
  addPoints(user, state.clock, -n, `Shared with ${to.first} ${to.last[0]}. (${to.rewards.number})`, null);
  addPoints(to, state.clock, n, `Received from ${user.first} ${user.last[0]}. (${user.rewards.number})`, null);
  bumpYear(state, user, 'shared', n);
  sendEmail(state, user, 'points_shared', 'You shared Guest Rewards points', `You shared ${n.toLocaleString()} points with ${to.first} ${to.last}. New balance: ${user.rewards.points.toLocaleString()} points.`, null);
  sendEmail(state, to, 'points_received', `${user.first} shared Guest Rewards points with you`, `${user.first} ${user.last} shared ${n.toLocaleString()} points with you. New balance: ${to.rewards.points.toLocaleString()} points.`, null);
  return { shared: n, to: { first: to.first, last: to.last, number: to.rewards.number }, balance: user.rewards.points };
}

export function availableCoupons(state, user, type) {
  const today = state.clock.slice(0, 10);
  return user.rewards.coupons.filter((c) => c.status === 'available' && c.expires >= today && (!type || c.type === type));
}
function takeCoupon(state, user, id, type) {
  const c = availableCoupons(state, user, type).find((x) => x.id === id) || (!id && availableCoupons(state, user, type)[0]);
  if (!c) throw new UserError(`No available ${type} coupon${id ? ` ${id}` : ''} on your account.`, 'no_coupon');
  return c;
}
export function returnCoupon(user, id) {
  const c = user.rewards.coupons.find((x) => x.id === id);
  if (c) {
    c.status = 'available';
    c.usedOn = null;
  }
}

export function upgradeLeg(state, user, resId, legId, couponId) {
  const res = getReservation(state, user, resId);
  const leg = res.legs.find((l) => l.id === legId);
  if (!leg) throw new UserError(`Segment ${legId} not found.`, 'not_found', 404);
  if (legState(state, leg) !== 'upcoming') throw new UserError('Only upcoming segments can be upgraded.', 'departed');
  const run = parseRunId(leg.runId);
  if (leg.cls !== 'coach') throw new UserError(`This segment is already ${CLASS_LABEL[leg.cls]}.`, 'not_eligible');
  if (!run.classes.includes('business')) throw new UserError(`Train ${run.no} has no Business class.`, 'not_eligible');
  if (leg.addons.some((a) => a.type === 'pet')) throw new UserError('Pets travel in Coach only; remove the pet or keep Coach.', 'not_eligible');
  const need = res.passengers.filter((p) => PAX_TYPES[p.type].seat).length;
  if (inventory(state, run, 'business', leg.id).left < need) throw new UserError(`Business class is full on train ${run.no}.`, 'sold_out');
  const coupon = takeCoupon(state, user, couponId, 'upgrade');
  coupon.status = 'used';
  coupon.usedOn = `${res.id}/${leg.id}`;
  leg.cls = 'business';
  leg.upgradeCoupon = coupon.id;
  leg.product = `Business (upgraded from ${leg.product})`;
  res.history.push({ at: state.clock, action: 'upgraded', detail: `${leg.id} upgraded to Business with coupon ${coupon.id}.` });
  sendEmail(state, user, 'upgrade_confirmation', `Amtrak: Upgrade confirmed for ${res.id}`, `Your trip on train ${leg.trainNo} (${leg.from}–${leg.to}) is upgraded to Business class with coupon ${coupon.id}.`, res.id);
  return { reservationId: res.id, leg, coupon };
}

// Companion coupon: the first eligible companion (second passenger age 13+) rides free.
export function companionIndex(passengers) {
  return passengers.findIndex((p, i) => i > 0 && !['child', 'infant'].includes(p.type));
}
export function applyCompanion(state, user, couponId, passengers, legs) {
  const coupon = takeCoupon(state, user, couponId, 'companion');
  const i = companionIndex(passengers);
  if (i < 0) throw new UserError('A companion coupon needs a second passenger age 13 or older.', 'not_eligible');
  for (const l of legs) {
    if (!['VALUE', 'FLEX'].includes(l.fare) || !['coach', 'business'].includes(l.cls)) throw new UserError('Companion coupons are valid on Value or Flex fares in Coach or Business only.', 'not_eligible');
    l.pax[i] = { fareCents: 0, points: 0, companion: true };
    l.fareCents = l.pax.reduce((s, x) => s + x.fareCents, 0);
    l.pointsCost = l.pax.reduce((s, x) => s + x.points, 0);
  }
  return { coupon, paxIndex: i };
}

export const couponExpiryDefault = (state) => addDays(state.clock.slice(0, 10), 365);

// Domain operations shared by the web pages and the JSON API.
// Every write goes through here so GUI and API agents reach identical state.
import { STATION, getRun, parseRunId, segment, searchRuns, etStamp, localStamp, serviceWindowContains } from './data.js';
import {
  classFares, paxFareCents, paxPoints, lowestAvailable, seatMap, inventory, PAX_TYPES, PAX_ORDER, ADDONS,
  MAX_PASSENGERS, PET_MAX_MINUTES, FEE_RATE, FARES, productLabel, CLASS_LABEL,
} from './pricing.js';
import { earnFor, applyCompanion, returnCoupon } from './rewards.js';
import { UserError, makeCode, luhnOk, cardBrand, stampAddMinutes, minutesBetween, money, isValidDay, addDays, fmtStamp } from './util.js';

const seatPax = (passengers) => passengers.filter((p) => PAX_TYPES[p.type].seat).length;
const adultLike = (t) => !['child', 'infant'].includes(t);

// ---------------------------------------------------------------- search
export function search(state, { from, to, date, passengers }) {
  if (!STATION[from]) throw new UserError(`Unknown origin station "${from}".`, 'unknown_station');
  if (!STATION[to]) throw new UserError(`Unknown destination station "${to}".`, 'unknown_station');
  if (from === to) throw new UserError('Origin and destination must be different.', 'same_station');
  if (!isValidDay(date)) throw new UserError('Enter a valid departure date.', 'invalid_date');
  if (!serviceWindowContains(date)) throw new UserError('Tickets can be booked for travel through February 28, 2027.', 'outside_window');
  const pax = passengers && passengers.length ? passengers : [{ type: 'adult' }];
  const results = [];
  for (const { run, seg } of searchRuns(from, to, date)) {
    const departed = seg.depET <= state.clock;
    const ev = state.runEvents[run.id] || {};
    const classes = run.classes.map((cls) => {
      const info = classFares(state, run, cls, from, to);
      const options = info.options.map((o) => {
        const total = pax.reduce((s, p) => s + paxFareCents(o.adultCents, o.fare, p.type), 0);
        const points = pax.reduce((s, p) => s + paxPoints(info, o.fare, p.type), 0);
        return { ...o, totalCents: total, points, available: o.available && !departed && info.seatsLeft >= seatPax(pax) };
      });
      const lowest = lowestAvailable({ options });
      return { cls, label: CLASS_LABEL[cls], seatsLeft: info.seatsLeft, lowestAdultCents: lowest, options, seatSelection: run.features.seatSelection.includes(cls) };
    });
    results.push({
      runId: run.id,
      trainNo: run.no,
      route: run.route,
      kind: run.kind,
      from,
      to,
      depLocal: seg.depLocal,
      arrLocal: seg.arrLocal,
      duration: seg.duration,
      stops: seg.stopsBetween,
      miles: seg.miles,
      departed,
      cancelled: !!ev.cancelled,
      delayMin: ev.delayMin || 0,
      petsAllowed: run.features.pets && seg.duration <= PET_MAX_MINUTES && run.classes.includes('coach'),
      bikesAllowed: run.features.bikes,
      classes,
    });
  }
  return results;
}

// ---------------------------------------------------------------- order quote
function normalizePassengers(list) {
  if (!Array.isArray(list) || !list.length) throw new UserError('Add at least one passenger.', 'no_passengers');
  if (list.length > MAX_PASSENGERS) throw new UserError(`A reservation can have at most ${MAX_PASSENGERS} passengers.`, 'too_many_passengers');
  const out = list.map((p, i) => {
    const type = p.type || 'adult';
    if (!PAX_TYPES[type]) throw new UserError(`Passenger ${i + 1}: unknown passenger type "${type}".`, 'invalid_passenger');
    const first = String(p.first || '').trim();
    const last = String(p.last || '').trim();
    if (!first || !last) throw new UserError(`Passenger ${i + 1}: first and last name are required.`, 'invalid_passenger');
    if ((type === 'child' || type === 'infant') && p.dob && !isValidDay(p.dob)) throw new UserError(`Passenger ${i + 1}: date of birth must be YYYY-MM-DD.`, 'invalid_passenger');
    return { first, last, type, dob: p.dob || null };
  });
  const adults = out.filter((p) => adultLike(p.type)).length;
  if (!adults) throw new UserError('Children and infants must travel with at least one passenger age 13 or older.', 'unaccompanied_minor');
  if (out.filter((p) => p.type === 'infant').length > adults) throw new UserError('Each infant must sit on the lap of a different adult passenger.', 'too_many_infants');
  return out;
}

function priceLeg(state, legReq, passengers, { ignoreLegId, allowDeparted } = {}) {
  const run = parseRunId(legReq.runId);
  if (!run) throw new UserError(`Train run "${legReq.runId}" does not exist.`, 'unknown_train');
  const seg = segment(run, legReq.from, legReq.to);
  if (!seg) throw new UserError(`Train ${run.no} does not carry passengers from ${legReq.from} to ${legReq.to}.`, 'invalid_segment');
  if (!allowDeparted && seg.depET <= state.clock) throw new UserError(`Train ${run.no} has already departed ${legReq.from}.`, 'departed');
  if (state.runEvents[run.id]?.cancelled) throw new UserError(`Train ${run.no} on this date has been cancelled.`, 'train_cancelled');
  const cls = legReq.cls;
  if (!run.classes.includes(cls)) throw new UserError(`${CLASS_LABEL[cls] || cls} is not sold on train ${run.no}.`, 'invalid_class');
  const info = classFares(state, run, cls, legReq.from, legReq.to, ignoreLegId);
  const opt = info.options.find((o) => o.fare === legReq.fare);
  if (!opt) throw new UserError(`${legReq.fare} fares are not sold for ${CLASS_LABEL[cls]} on this train.`, 'invalid_fare');
  if (!opt.available) throw new UserError(`${opt.label} is sold out on train ${run.no}. Choose another fare or train.`, 'sold_out');
  const need = seatPax(passengers);
  if (info.seatsLeft < need) throw new UserError(`Only ${info.seatsLeft} ${CLASS_LABEL[cls]} seats are left on train ${run.no}.`, 'sold_out');

  const pax = passengers.map((p) => ({ fareCents: paxFareCents(opt.adultCents, opt.fare, p.type), points: paxPoints(info, opt.fare, p.type) }));

  // seats
  const seats = {};
  if (legReq.seats && Object.keys(legReq.seats).length) {
    if (!run.features.seatSelection.includes(cls)) throw new UserError(`Seat selection is not available for ${CLASS_LABEL[cls]} on train ${run.no}.`, 'no_seat_selection');
    const map = Object.fromEntries(seatMap(state, run, cls, ignoreLegId).map((s) => [s.id, s]));
    const chosen = new Set();
    for (const [k, seat] of Object.entries(legReq.seats)) {
      if (!seat) continue;
      const i = Number(k);
      const p = passengers[i];
      if (!p) throw new UserError(`Seat ${seat}: passenger ${i + 1} does not exist.`, 'invalid_seat');
      if (!PAX_TYPES[p.type].seat) throw new UserError('Infants on a lap do not get a seat.', 'invalid_seat');
      if (!map[seat]) throw new UserError(`Seat ${seat} does not exist in ${CLASS_LABEL[cls]}.`, 'invalid_seat');
      if (map[seat].taken) throw new UserError(`Seat ${seat} is already taken.`, 'seat_taken');
      if (chosen.has(seat)) throw new UserError(`Seat ${seat} was chosen twice.`, 'invalid_seat');
      chosen.add(seat);
      seats[i] = seat;
    }
  }

  // add-ons
  const addons = [];
  const inv = inventory(state, run, cls, ignoreLegId);
  let pets = inv.booked.pets;
  let bikes = inv.booked.bikes;
  for (const a of legReq.addons || []) {
    const def = ADDONS[a.type];
    if (!def) throw new UserError(`Unknown add-on "${a.type}".`, 'invalid_addon');
    const i = Number(a.paxIndex);
    const p = passengers[i];
    if (!p) throw new UserError(`Add-on for passenger ${i + 1}: passenger does not exist.`, 'invalid_addon');
    if (addons.some((x) => x.type === a.type && x.paxIndex === i)) throw new UserError(`Passenger ${i + 1} already has a ${def.label.toLowerCase()}.`, 'invalid_addon');
    if (a.type === 'pet') {
      if (!run.features.pets) throw new UserError('Pets are not allowed on Acela trains.', 'pet_not_allowed');
      if (cls !== 'coach') throw new UserError('Pets may travel in Coach only.', 'pet_not_allowed');
      if (seg.duration > PET_MAX_MINUTES) throw new UserError('Pets are allowed only on trips of 7 hours or less.', 'pet_not_allowed');
      if (!adultLike(p.type)) throw new UserError('A pet must be booked by an adult passenger.', 'pet_not_allowed');
      if (++pets > def.perRun) throw new UserError(`All pet spaces on train ${run.no} are taken.`, 'addon_sold_out');
    }
    if (a.type === 'bike') {
      if (!run.features.bikes) throw new UserError('Bicycle reservations are not available on Acela trains.', 'bike_not_allowed');
      if (p.type === 'infant') throw new UserError('An infant cannot bring a bicycle.', 'bike_not_allowed');
      if (++bikes > def.perRun) throw new UserError(`All bicycle spaces on train ${run.no} are taken.`, 'addon_sold_out');
    }
    addons.push({ type: a.type, paxIndex: i, cents: def.price });
  }

  return {
    run,
    seg,
    runId: run.id,
    trainNo: run.no,
    route: run.route,
    from: legReq.from,
    to: legReq.to,
    cls,
    fare: opt.fare,
    product: opt.label,
    pax,
    fareCents: pax.reduce((s, x) => s + x.fareCents, 0),
    pointsCost: pax.reduce((s, x) => s + x.points, 0),
    seats,
    addons,
    addonCents: addons.reduce((s, x) => s + x.cents, 0),
  };
}

function resolveVouchers(state, user, codes) {
  const out = [];
  for (const raw of codes || []) {
    const code = String(raw || '').trim().toUpperCase();
    if (!code) continue;
    const v = state.vouchers[code];
    if (!v || v.userId !== user.id) throw new UserError(`eVoucher ${code} was not found on your account.`, 'invalid_voucher');
    if (v.expires < state.clock.slice(0, 10)) throw new UserError(`eVoucher ${code} expired on ${v.expires}.`, 'voucher_expired');
    if (v.balanceCents <= 0) throw new UserError(`eVoucher ${code} has no remaining balance.`, 'voucher_empty');
    if (out.includes(v)) continue;
    out.push(v);
  }
  return out;
}

export function resolveCard(state, user, payment, amount) {
  if (payment.cardId) {
    const c = user.cards.find((x) => x.id === payment.cardId);
    if (!c) throw new UserError('Selected card was not found in your wallet.', 'invalid_card');
    if (c.exp < state.clock.slice(0, 7)) throw new UserError(`${c.brand} ending ${c.last4} has expired.`, 'card_expired');
    if (c.balanceCents + amount > c.limitCents) throw new UserError(`${c.brand} ending ${c.last4} was declined: insufficient available credit.`, 'card_declined');
    return { card: c, isNew: false };
  }
  const n = payment.newCard;
  if (!n) throw new UserError('Choose a saved card or enter a new card.', 'payment_required');
  const number = String(n.number || '').replace(/\D/g, '');
  if (!luhnOk(number)) throw new UserError('Card number is not valid.', 'invalid_card');
  const m = /^(\d{2})\/(\d{2})$/.exec(String(n.exp || '').trim());
  if (!m || +m[1] < 1 || +m[1] > 12) throw new UserError('Expiration date must be MM/YY.', 'invalid_card');
  const exp = `20${m[2]}-${m[1]}`;
  if (exp < state.clock.slice(0, 7)) throw new UserError('This card has expired.', 'card_expired');
  if (!/^\d{3,4}$/.test(String(n.cvv || ''))) throw new UserError('Security code must be 3 or 4 digits.', 'invalid_card');
  if (!String(n.name || '').trim()) throw new UserError('Name on card is required.', 'invalid_card');
  if (!/^\d{5}$/.test(String(n.zip || ''))) throw new UserError('Billing ZIP code must be 5 digits.', 'invalid_card');
  if (number.endsWith('0002')) throw new UserError('Your card was declined by the issuer. Try another card.', 'card_declined');
  const card = {
    id: 'c_' + makeCode(state, 6).toLowerCase(),
    brand: cardBrand(number),
    last4: number.slice(-4),
    exp,
    name: String(n.name).trim(),
    zip: String(n.zip),
    limitCents: 500000,
    balanceCents: 0,
    transactions: [],
  };
  return { card, isNew: true, save: !!n.save };
}

export function quoteOrder(state, user, order) {
  const passengers = normalizePassengers(order.passengers);
  if (!Array.isArray(order.legs) || order.legs.length < 1 || order.legs.length > 2) throw new UserError('An order has one leg (one-way) or two legs (round trip).', 'invalid_legs');
  const legs = order.legs.map((l) => priceLeg(state, l, passengers));
  if (legs.length === 2 && legs[1].seg.depET <= legs[0].seg.arrET) throw new UserError('The return train must leave after the outbound train arrives.', 'invalid_return');

  const payment = order.payment || { method: 'card' };
  const method = payment.method === 'points' ? 'points' : 'card';
  const companion = payment.companionCouponId ? applyCompanion(state, user, payment.companionCouponId === 'auto' ? null : payment.companionCouponId, passengers, legs) : null;
  const fareCents = legs.reduce((s, l) => s + l.fareCents, 0);
  const addonCents = legs.reduce((s, l) => s + l.addonCents, 0);
  const pointsCost = legs.reduce((s, l) => s + l.pointsCost, 0);
  const pointsCharge = method === 'points' ? pointsCost : 0;
  if (method === 'points' && pointsCharge > user.rewards.points)
    throw new UserError(`This trip costs ${pointsCharge.toLocaleString()} points; you have ${user.rewards.points.toLocaleString()}.`, 'insufficient_points');
  let cashDue = (method === 'points' ? 0 : fareCents) + addonCents;
  const vouchers = method === 'card' || addonCents ? resolveVouchers(state, user, payment.vouchers) : [];
  const voucherApplied = [];
  for (const v of vouchers) {
    if (cashDue <= 0) break;
    const use = Math.min(v.balanceCents, cashDue);
    voucherApplied.push({ code: v.code, cents: use });
    cashDue -= use;
  }
  const earn = method === 'card' ? earnFor(user, fareCents).total : 0;
  return {
    passengers,
    legs,
    method,
    fareCents,
    addonCents,
    pointsCost,
    pointsCharge,
    totalCashCents: (method === 'points' ? 0 : fareCents) + addonCents,
    voucherApplied,
    voucherCents: voucherApplied.reduce((s, v) => s + v.cents, 0),
    cardCharge: cashDue,
    earn,
    companion: companion ? { couponId: companion.coupon.id, paxIndex: companion.paxIndex } : null,
  };
}

// ---------------------------------------------------------------- purchase
export function purchase(state, user, order) {
  const q = quoteOrder(state, user, order);
  const payment = order.payment || {};
  if (order.expectedCardCharge !== undefined && order.expectedCardCharge !== null && Number(order.expectedCardCharge) !== q.cardCharge)
    throw new UserError(`The price changed to ${money(q.cardCharge)}. Review the new total and try again.`, 'price_changed', 409);
  if (order.expectedPoints !== undefined && order.expectedPoints !== null && Number(order.expectedPoints) !== q.pointsCharge)
    throw new UserError(`The points price changed to ${q.pointsCharge.toLocaleString()} points. Review and try again.`, 'price_changed', 409);
  let cardRes = null;
  if (q.cardCharge > 0) cardRes = resolveCard(state, user, payment, q.cardCharge);

  const id = makeCode(state, 6);
  const now = state.clock;
  // allocate vouchers and card across legs in order
  const pool = q.voucherApplied.map((v) => ({ ...v }));
  const legs = q.legs.map((l, k) => {
    const cash = (q.method === 'points' ? 0 : l.fareCents) + l.addonCents;
    let need = cash;
    const used = [];
    for (const v of pool) {
      if (need <= 0) break;
      const take = Math.min(v.cents, need);
      if (take > 0) {
        used.push({ code: v.code, cents: take });
        v.cents -= take;
        need -= take;
      }
    }
    return {
      id: `L${k + 1}`,
      dir: k === 0 ? 'out' : 'ret',
      runId: l.runId,
      trainNo: l.trainNo,
      route: l.route,
      runDay: l.run.day,
      from: l.from,
      to: l.to,
      depLocal: l.seg.depLocal,
      arrLocal: l.seg.arrLocal,
      depET: l.seg.depET,
      arrET: l.seg.arrET,
      cls: l.cls,
      fare: l.fare,
      product: l.product,
      pax: l.pax,
      fareCents: l.fareCents,
      pointsCost: l.pointsCost,
      seats: l.seats,
      addons: l.addons,
      addonCents: l.addonCents,
      paid: { card: need, voucher: cash - need, points: q.method === 'points' ? l.pointsCost : 0 },
      vouchersUsed: used,
      pointsEarned: q.method === 'card' ? earnFor(user, l.fareCents).total : 0,
      pointsBase: q.method === 'card' ? earnFor(user, l.fareCents).base : 0,
      pointsPosted: false,
      status: 'active',
      history: [],
    };
  });

  // apply payments
  for (const v of q.voucherApplied) {
    const vv = state.vouchers[v.code];
    vv.balanceCents -= v.cents;
    vv.history.push({ at: now, cents: -v.cents, desc: `Applied to reservation ${id}`, resId: id });
  }
  let card = null;
  if (cardRes) {
    card = cardRes.card;
    if (cardRes.isNew && cardRes.save) user.cards.push(card);
    chargeCard(state, card, q.cardCharge, `AMTRAK ${id} ${q.legs[0].from}-${q.legs[0].to}`, id);
  }
  if (q.pointsCharge) addPoints(user, now, -q.pointsCharge, `Redeemed for reservation ${id}`, id);
  if (q.companion) {
    const c = user.rewards.coupons.find((x) => x.id === q.companion.couponId);
    c.status = 'used';
    c.usedOn = id;
  }

  const res = {
    id,
    userId: user.id,
    createdAt: now,
    payMethod: q.method,
    card: card ? { id: card.id, brand: card.brand, last4: card.last4, saved: user.cards.includes(card) } : null,
    companionCoupon: q.companion,
    passengers: q.passengers,
    legs,
    history: [{ at: now, action: 'booked', detail: `Booked ${legs.length === 2 ? 'round trip' : 'one-way'} for ${q.passengers.length} passenger(s).` }],
  };
  state.reservations[id] = res;
  sendEmail(state, user, 'booking_confirmation', `Amtrak: Your reservation ${id} is confirmed`, confirmationText(state, res), id);
  return res;
}

export function chargeCard(state, card, cents, desc, resId) {
  card.balanceCents += cents;
  card.transactions.push({ id: 't_' + makeCode(state, 8).toLowerCase(), at: state.clock, desc, amountCents: cents, resId });
}
export function addPoints(user, at, n, desc, resId) {
  user.rewards.points += n;
  user.rewards.activity.push({ at, points: n, desc, resId, balance: user.rewards.points });
}
function findCard(state, res) {
  if (!res.card) return null;
  const user = state.users[res.userId];
  let c = user.cards.find((x) => x.id === res.card.id);
  if (!c) {
    // unsaved card used once: keep a ledger for refunds
    state.unsavedCards = state.unsavedCards || {};
    c = state.unsavedCards[res.card.id] ||= { ...res.card, balanceCents: 0, limitCents: 0, transactions: [] };
  }
  return c;
}
function issueVoucher(state, user, cents, source, resId) {
  const code = 'EV' + makeCode(state, 8);
  const v = {
    code,
    userId: user.id,
    originalCents: cents,
    balanceCents: cents,
    issuedAt: state.clock,
    expires: addDays(state.clock.slice(0, 10), 365),
    source,
    resId,
    history: [{ at: state.clock, cents, desc: source, resId }],
  };
  state.vouchers[code] = v;
  return v;
}

// ---------------------------------------------------------------- status helpers
export function runEvent(state, runIdStr) {
  return state.runEvents[runIdStr] || {};
}
export function legState(state, leg) {
  if (leg.status === 'cancelled') return 'cancelled';
  const ev = runEvent(state, leg.runId);
  if (ev.cancelled) return 'train_cancelled';
  const arr = stampAddMinutes(leg.arrET, ev.delayMin || 0);
  const dep = stampAddMinutes(leg.depET, ev.delayMin || 0);
  if (arr <= state.clock) return 'completed';
  if (dep <= state.clock) return 'in_progress';
  return 'upcoming';
}
export function reservationStatus(state, res) {
  const s = res.legs.map((l) => legState(state, l));
  if (s.every((x) => x === 'cancelled')) return 'Cancelled';
  if (s.includes('train_cancelled')) return 'Action needed';
  if (s.every((x) => x === 'completed' || x === 'cancelled')) return 'Completed';
  if (s.some((x) => x === 'cancelled')) return 'Partially cancelled';
  return 'Confirmed';
}
const within24h = (state, res) => minutesBetween(res.createdAt, state.clock) < 24 * 60;

export function getReservation(state, user, id) {
  const res = state.reservations[String(id || '').toUpperCase()];
  if (!res || res.userId !== user.id) throw new UserError(`Reservation ${id} was not found on your account.`, 'not_found', 404);
  return res;
}

// ---------------------------------------------------------------- cancel
export function cancelQuote(state, user, resId, legIds, option = 'refund') {
  const res = getReservation(state, user, resId);
  const ids = legIds && legIds.length ? legIds : res.legs.filter((l) => l.status === 'active').map((l) => l.id);
  if (!ids.length) throw new UserError(`Reservation ${res.id} is already cancelled.`, 'already_cancelled');
  if (!['refund', 'evoucher'].includes(option)) throw new UserError('Refund option must be "refund" or "evoucher".', 'invalid_option');
  const lines = ids.map((lid) => {
    const leg = res.legs.find((l) => l.id === lid);
    if (!leg) throw new UserError(`Trip segment ${lid} does not exist on ${res.id}.`, 'not_found', 404);
    const st = legState(state, leg);
    if (st === 'cancelled') throw new UserError(`Segment ${lid} is already cancelled.`, 'already_cancelled');
    if (st === 'completed' || st === 'in_progress') throw new UserError(`Segment ${lid} has already departed and can no longer be cancelled.`, 'departed');
    const operator = st === 'train_cancelled';
    const in24 = within24h(state, res);
    const full = operator || in24 || leg.fare === 'FLEX';
    const reason = operator ? 'Train cancelled by Amtrak' : in24 ? 'Cancelled within 24 hours of booking' : `${FARES[leg.fare].label} fare rules`;
    const fareCash = res.payMethod === 'card' ? leg.fareCents : 0;
    const { card, voucher, points } = leg.paid;
    let toCard = 0;
    let toVoucher = 0;
    let toPoints = 0;
    let fee = 0;
    let pointsFee = 0;
    if (full) {
      toCard = card;
      toVoucher = voucher;
      toPoints = points;
    } else if (leg.fare === 'VALUE') {
      toPoints = points;
      if (option === 'evoucher') toVoucher = card + voucher;
      else {
        fee = Math.round(fareCash * FEE_RATE);
        toVoucher = voucher;
        toCard = card - fee;
        if (toCard < 0) {
          toVoucher += toCard;
          toCard = 0;
        }
      }
    } else {
      // SAVER
      fee = Math.round(fareCash * FEE_RATE);
      toVoucher = Math.max(0, card + voucher - fee);
      pointsFee = Math.round(points * FEE_RATE);
      toPoints = points - pointsFee;
    }
    return { legId: lid, reason, full, fee, pointsFee, toCard, toVoucher, toPoints, revokePoints: leg.pointsPosted ? leg.pointsEarned || 0 : 0, pendingRemoved: leg.pointsPosted ? 0 : leg.pointsEarned || 0, optionApplies: !full && leg.fare === 'VALUE' };
  });
  const sum = (k) => lines.reduce((s, l) => s + l[k], 0);
  return {
    reservationId: res.id,
    option,
    lines,
    feeCents: sum('fee'),
    pointsFee: sum('pointsFee'),
    refundToCardCents: sum('toCard'),
    eVoucherCents: sum('toVoucher'),
    pointsReturned: sum('toPoints'),
    pointsRevoked: sum('revokePoints'),
    pendingPointsRemoved: sum('pendingRemoved'),
    card: res.card,
  };
}

export function cancelConfirm(state, user, resId, legIds, option = 'refund') {
  const q = cancelQuote(state, user, resId, legIds, option);
  const res = getReservation(state, user, resId);
  const now = state.clock;
  if (q.refundToCardCents) {
    const card = findCard(state, res);
    chargeCard(state, card, -q.refundToCardCents, `AMTRAK REFUND ${res.id}`, res.id);
  }
  let voucher = null;
  if (q.eVoucherCents) voucher = issueVoucher(state, user, q.eVoucherCents, `Cancellation of reservation ${res.id}`, res.id);
  if (q.pointsReturned) addPoints(user, now, q.pointsReturned, `Points returned: cancellation of ${res.id}`, res.id);
  if (q.pointsRevoked) addPoints(user, now, -q.pointsRevoked, `Earned points removed: cancellation of ${res.id}`, res.id);
  for (const line of q.lines) {
    const leg = res.legs.find((l) => l.id === line.legId);
    leg.status = 'cancelled';
    leg.cancelledAt = now;
    leg.refund = { ...line, voucherCode: voucher ? voucher.code : null };
    leg.paid = { card: 0, voucher: 0, points: 0 };
    leg.pointsEarned = 0;
    leg.pointsBase = 0;
    if (leg.upgradeCoupon) returnCoupon(user, leg.upgradeCoupon);
  }
  if (res.companionCoupon && res.legs.every((l) => l.status === 'cancelled')) returnCoupon(user, res.companionCoupon.couponId);
  const result = { ...q, voucherCode: voucher ? voucher.code : null, status: reservationStatus(state, res) };
  res.history.push({ at: now, action: 'cancelled', detail: `Cancelled ${q.lines.map((l) => l.legId).join(', ')}. Card refund ${money(q.refundToCardCents)}, eVoucher ${money(q.eVoucherCents)}, points returned ${q.pointsReturned}, fee ${money(q.feeCents)}.` });
  sendEmail(state, user, 'cancellation_confirmation', `Amtrak: Cancellation confirmed for reservation ${res.id}`, cancellationText(state, res, result), res.id);
  return result;
}

// ---------------------------------------------------------------- change
export function changeQuote(state, user, resId, legId, sel) {
  const res = getReservation(state, user, resId);
  const leg = res.legs.find((l) => l.id === legId);
  if (!leg) throw new UserError(`Trip segment ${legId} does not exist on ${res.id}.`, 'not_found', 404);
  const st = legState(state, leg);
  if (st === 'cancelled') throw new UserError('This segment is cancelled and cannot be changed.', 'already_cancelled');
  if (st === 'completed' || st === 'in_progress') throw new UserError('This segment has already departed and cannot be changed.', 'departed');
  const run = parseRunId(sel.runId);
  if (!run) throw new UserError(`Train run "${sel.runId}" does not exist.`, 'unknown_train');
  if (sel.runId === leg.runId && sel.cls === leg.cls && sel.fare === leg.fare) throw new UserError('Choose a different train, class or fare.', 'no_change');
  const other = res.legs.find((l) => l.id !== leg.id && l.status === 'active');
  const priced = priceLeg(
    state,
    { runId: sel.runId, from: leg.from, to: leg.to, cls: sel.cls, fare: sel.fare, seats: sel.seats, addons: leg.addons.map((a) => ({ type: a.type, paxIndex: a.paxIndex })) },
    res.passengers,
    { ignoreLegId: leg.id }
  );
  if (res.companionCoupon) {
    const i = res.companionCoupon.paxIndex;
    if (!['VALUE', 'FLEX'].includes(priced.fare) || !['coach', 'business'].includes(priced.cls)) throw new UserError('This reservation uses a companion coupon: choose a Value or Flex fare in Coach or Business.', 'not_eligible');
    priced.pax[i] = { fareCents: 0, points: 0, companion: true };
    priced.fareCents = priced.pax.reduce((sum, x) => sum + x.fareCents, 0);
    priced.pointsCost = priced.pax.reduce((sum, x) => sum + x.points, 0);
  }
  if (other) {
    if (leg.dir === 'out' && priced.seg.arrET >= other.depET) throw new UserError('The new outbound train must arrive before your return train leaves.', 'invalid_return');
    if (leg.dir === 'ret' && priced.seg.depET <= other.arrET) throw new UserError('The new return train must leave after your outbound train arrives.', 'invalid_return');
  }
  const waived = st === 'train_cancelled';
  const in24 = within24h(state, res);
  const out = { reservationId: res.id, legId, waived, newLeg: priced, method: res.payMethod };
  if (res.payMethod === 'points') {
    const fee = leg.fare === 'SAVER' && !waived && !in24 ? Math.round(leg.pointsCost * FEE_RATE) : 0;
    let diff = priced.pointsCost - leg.pointsCost;
    if (waived && diff > 0) diff = 0;
    const net = diff + fee;
    if (net > user.rewards.points) throw new UserError(`This change costs ${net.toLocaleString()} more points; you have ${user.rewards.points.toLocaleString()}.`, 'insufficient_points');
    Object.assign(out, { feePoints: fee, diffPoints: diff, netPoints: net, chargeCents: 0, creditCents: 0, creditTo: null, feeCents: 0, diffCents: 0 });
  } else {
    const fee = leg.fare === 'SAVER' && !waived && !in24 ? Math.round(leg.fareCents * FEE_RATE) : 0;
    let diff = priced.fareCents - leg.fareCents;
    if (waived) diff = 0; // operator cancellation: no fare difference either way
    const net = diff + fee;
    const creditTo = net < 0 ? (leg.fare === 'FLEX' ? 'card' : 'evoucher') : null;
    Object.assign(out, { feeCents: fee, diffCents: diff, chargeCents: Math.max(0, net), creditCents: Math.max(0, -net), creditTo, feePoints: 0, diffPoints: 0, netPoints: 0 });
  }
  return out;
}

export function changeConfirm(state, user, resId, legId, sel, payment = {}) {
  const q = changeQuote(state, user, resId, legId, sel);
  const res = getReservation(state, user, resId);
  const leg = res.legs.find((l) => l.id === legId);
  const now = state.clock;
  if (sel.expectedCharge !== undefined && sel.expectedCharge !== null && Number(sel.expectedCharge) !== q.chargeCents)
    throw new UserError(`The amount due changed to ${money(q.chargeCents)}. Review and try again.`, 'price_changed', 409);
  let voucher = null;
  const before = { runId: leg.runId, trainNo: leg.trainNo, depLocal: leg.depLocal, cls: leg.cls, fare: leg.fare, fareCents: leg.fareCents, pointsCost: leg.pointsCost };
  if (res.payMethod === 'points') {
    if (q.netPoints) addPoints(user, now, -q.netPoints, q.netPoints > 0 ? `Change to reservation ${res.id}` : `Points returned: change to ${res.id}`, res.id);
    leg.paid.points += q.diffPoints;
  } else {
    if (q.chargeCents) {
      let card;
      if (payment.cardId || payment.newCard) {
        const r = resolveCard(state, user, payment, q.chargeCents);
        card = r.card;
        if (r.isNew && r.save) user.cards.push(card);
      } else {
        card = findCard(state, res);
        if (!card) throw new UserError('Choose a card to pay the difference.', 'payment_required');
      }
      chargeCard(state, card, q.chargeCents, `AMTRAK CHANGE ${res.id}`, res.id);
    }
    if (q.creditCents) {
      if (q.creditTo === 'card') chargeCard(state, findCard(state, res), -q.creditCents, `AMTRAK REFUND ${res.id}`, res.id);
      else voucher = issueVoucher(state, user, q.creditCents, `Fare difference from change to ${res.id}`, res.id);
    }
    // money held by the segment moves by the fare difference; the fee is not refundable later
    if (q.diffCents > 0) leg.paid.card += q.diffCents;
    else if (q.diffCents < 0) {
      let left = -q.diffCents;
      const fromV = Math.min(leg.paid.voucher, left);
      leg.paid.voucher -= fromV;
      left -= fromV;
      leg.paid.card = Math.max(0, leg.paid.card - left);
    }
    const e = earnFor(user, q.newLeg.fareCents);
    leg.pointsEarned = e.total;
    leg.pointsBase = e.base;
  }
  const n = q.newLeg;
  Object.assign(leg, {
    runId: n.runId, trainNo: n.trainNo, route: n.route, runDay: n.run.day, depLocal: n.seg.depLocal, arrLocal: n.seg.arrLocal,
    depET: n.seg.depET, arrET: n.seg.arrET, cls: n.cls, fare: n.fare, product: n.product, pax: n.pax, fareCents: n.fareCents,
    pointsCost: n.pointsCost, seats: n.seats,
  });
  if (leg.upgradeCoupon) {
    returnCoupon(user, leg.upgradeCoupon);
    delete leg.upgradeCoupon;
  }
  leg.history.push({ at: now, before });
  const result = { ...q, newLeg: undefined, leg, voucherCode: voucher ? voucher.code : null };
  res.history.push({ at: now, action: 'changed', detail: `${leg.id}: train ${before.trainNo} ${fmtStamp(before.depLocal)} → train ${leg.trainNo} ${fmtStamp(leg.depLocal)}, ${leg.product}. Charged ${money(q.chargeCents)}${q.creditCents ? `, credit ${money(q.creditCents)} (${q.creditTo})` : ''}${q.netPoints ? `, points ${-q.netPoints}` : ''}.` });
  sendEmail(state, user, 'change_confirmation', `Amtrak: Your reservation ${res.id} has been changed`, changeText(state, res, leg, result), res.id);
  return result;
}

// ---------------------------------------------------------------- seats after booking
export function assignSeats(state, user, resId, legId, seats) {
  const res = getReservation(state, user, resId);
  const leg = res.legs.find((l) => l.id === legId);
  if (!leg) throw new UserError(`Trip segment ${legId} does not exist.`, 'not_found', 404);
  if (legState(state, leg) !== 'upcoming') throw new UserError('Seats can only be changed before departure.', 'departed');
  const run = parseRunId(leg.runId);
  if (!run.features.seatSelection.includes(leg.cls)) throw new UserError('Seat selection is not available for this class.', 'no_seat_selection');
  const map = Object.fromEntries(seatMap(state, run, leg.cls, leg.id).map((s) => [s.id, s]));
  const chosen = {};
  const used = new Set();
  for (const [k, seat] of Object.entries(seats || {})) {
    if (!seat) continue;
    const p = res.passengers[Number(k)];
    if (!p || !PAX_TYPES[p.type].seat) throw new UserError(`Passenger ${Number(k) + 1} cannot be assigned a seat.`, 'invalid_seat');
    if (!map[seat]) throw new UserError(`Seat ${seat} does not exist.`, 'invalid_seat');
    if (map[seat].taken || used.has(seat)) throw new UserError(`Seat ${seat} is not available.`, 'seat_taken');
    used.add(seat);
    chosen[k] = seat;
  }
  leg.seats = chosen;
  res.history.push({ at: state.clock, action: 'seats', detail: `${leg.id}: seats ${Object.values(chosen).join(', ') || 'cleared'}` });
  return leg;
}

// ---------------------------------------------------------------- train status
export function trainStatus(state, runIdStr) {
  const run = parseRunId(runIdStr);
  if (!run) throw new UserError(`No train ${runIdStr.split('-')[0]} runs on that date.`, 'unknown_train', 404);
  const ev = runEvent(state, run.id);
  const delay = ev.delayMin || 0;
  const stops = run.stops.map((s, i) => {
    const sched = i === 0 ? s.dep : s.arr;
    const schedLocal = localStamp(run, sched, s.code);
    const estLocal = stampAddMinutes(schedLocal, delay);
    const passedET = stampAddMinutes(etStamp(run, i === run.stops.length - 1 ? s.arr : s.dep), delay);
    return {
      code: s.code,
      name: STATION[s.code].name,
      scheduledLocal: schedLocal,
      estimatedLocal: estLocal,
      track: ev.tracks?.[s.code] || null,
      status: ev.cancelled ? 'Cancelled' : passedET <= state.clock ? (i === run.stops.length - 1 ? 'Arrived' : 'Departed') : delay ? `Late ${delay} min` : 'On time',
    };
  });
  const first = etStamp(run, run.stops[0].dep);
  const last = etStamp(run, run.stops[run.stops.length - 1].arr);
  let overall = 'Scheduled';
  if (ev.cancelled) overall = 'Cancelled';
  else if (stampAddMinutes(last, delay) <= state.clock) overall = 'Arrived';
  else if (stampAddMinutes(first, delay) <= state.clock) overall = delay ? `En route, ${delay} min late` : 'En route, on time';
  else if (delay) overall = `Expected ${delay} min late`;
  return { runId: run.id, trainNo: run.no, route: run.route, day: run.day, overall, delayMin: delay, reason: ev.reason || null, stops };
}

// ---------------------------------------------------------------- platform events
export function injectEvent(state, ev) {
  const run = parseRunId(ev.runId);
  if (!run) throw new UserError(`Unknown train run ${ev.runId}.`, 'unknown_train', 404);
  const rec = (state.runEvents[run.id] ||= {});
  const affected = [];
  for (const res of Object.values(state.reservations))
    for (const leg of res.legs) if (leg.runId === run.id && leg.status === 'active') affected.push({ res, leg });
  if (ev.type === 'delay') {
    rec.delayMin = Math.max(0, Number(ev.minutes) || 0);
    rec.reason = ev.reason || rec.reason || 'operational delay';
    for (const { res, leg } of affected)
      sendEmail(state, state.users[res.userId], 'train_delay', `Amtrak Alert: Train ${run.no} is running ${rec.delayMin} minutes late`,
        `Train ${run.no} (${run.route}) on ${run.day} is expected to depart ${STATION[leg.from].name} about ${rec.delayMin} minutes late due to ${rec.reason}.\nNew estimated departure: ${fmtStamp(stampAddMinutes(leg.depLocal, rec.delayMin))}.\nReservation ${res.id}.`, res.id);
  } else if (ev.type === 'cancel') {
    rec.cancelled = true;
    rec.reason = ev.reason || 'operational issues';
    for (const { res, leg } of affected)
      sendEmail(state, state.users[res.userId], 'train_cancelled', `Amtrak Alert: Train ${run.no} on ${run.day} has been cancelled`,
        `We're sorry. Train ${run.no} (${run.route}) on ${run.day} has been cancelled due to ${rec.reason}.\nYour trip ${STATION[leg.from].name} → ${STATION[leg.to].name} on reservation ${res.id} is affected.\nYou may change to another train at no additional cost, or cancel for a full refund to your original form of payment. Manage your trip at /trips/${res.id}.`, res.id);
  } else if (ev.type === 'track') {
    rec.tracks = { ...(rec.tracks || {}), [ev.station]: String(ev.track) };
  } else if (ev.type === 'clear') {
    delete state.runEvents[run.id];
  } else throw new UserError(`Unknown event type ${ev.type}.`, 'invalid_event');
  state.eventLog.push({ at: state.clock, ...ev, affectedReservations: [...new Set(affected.map((a) => a.res.id))] });
  return { runId: run.id, event: state.runEvents[run.id] || null, affectedReservations: [...new Set(affected.map((a) => a.res.id))] };
}

// ---------------------------------------------------------------- email
export function sendEmail(state, user, kind, subject, text, resId) {
  const email = { id: 'm_' + String(state.emails.length + 1).padStart(5, '0'), at: state.clock, from: 'Amtrak <no-reply@email.amtrak.example>', to: user.email, userId: user.id, kind, subject, text, resId: resId || null };
  state.emails.push(email);
  return email;
}

function paxLine(res) {
  return res.passengers.map((p, i) => `  ${i + 1}. ${p.first} ${p.last} (${PAX_TYPES[p.type].label})`).join('\n');
}
function legLine(state, l, passengers) {
  const seats = Object.entries(l.seats || {}).map(([i, s]) => `${passengers[i].first}: ${s}`).join(', ');
  const addons = (l.addons || []).map((a) => `${ADDONS[a.type].label} (${passengers[a.paxIndex].first})`).join(', ');
  return `Train ${l.trainNo} ${l.route} — ${STATION[l.from].name} → ${STATION[l.to].name}\n  Departs ${fmtStamp(l.depLocal)}, arrives ${fmtStamp(l.arrLocal)}\n  ${l.product}${seats ? `\n  Seats: ${seats}` : ''}${addons ? `\n  Add-ons: ${addons}` : ''}`;
}
function confirmationText(state, res) {
  const legs = res.legs.map((l) => legLine(state, l, res.passengers)).join('\n\n');
  const fare = res.legs.reduce((s, l) => s + l.fareCents, 0);
  const add = res.legs.reduce((s, l) => s + l.addonCents, 0);
  const card = res.legs.reduce((s, l) => s + l.paid.card, 0);
  const v = res.legs.reduce((s, l) => s + l.paid.voucher, 0);
  const p = res.legs.reduce((s, l) => s + l.paid.points, 0);
  const earned = res.legs.reduce((s, l) => s + l.pointsEarned, 0);
  return `Thank you for booking with Amtrak.\n\nReservation number: ${res.id}\nBooked: ${fmtStamp(res.createdAt)}\n\n${legs}\n\nPassengers:\n${paxLine(res)}\n\nPayment\n  Fare: ${res.payMethod === 'points' ? `${p.toLocaleString()} points` : money(fare)}\n  Add-ons: ${money(add)}\n  eVoucher applied: ${money(v)}\n  Charged to ${res.card ? `${res.card.brand} ending ${res.card.last4}` : 'card'}: ${money(card)}\n  Guest Rewards points to be earned after travel: ${earned}\n\nYour eTicket is attached and available in My Trips. Cancel within 24 hours of booking for a full refund.`;
}
function cancellationText(state, res, r) {
  return `Your cancellation is complete.\n\nReservation number: ${res.id}\nCancelled segments: ${r.lines.map((l) => {
    const leg = res.legs.find((x) => x.id === l.legId);
    return `train ${leg.trainNo} ${leg.from}→${leg.to} ${fmtStamp(leg.depLocal)}`;
  }).join('; ')}\n\nRefund to ${res.card ? `${res.card.brand} ending ${res.card.last4}` : 'card'}: ${money(r.refundToCardCents)}\neVoucher issued: ${money(r.eVoucherCents)}${r.voucherCode ? ` (code ${r.voucherCode})` : ''}\nPoints returned: ${r.pointsReturned.toLocaleString()}\nCancellation fee: ${money(r.feeCents)}${r.pointsFee ? ` and ${r.pointsFee.toLocaleString()} points` : ''}\nPending points removed: ${(r.pendingPointsRemoved || 0).toLocaleString()}\n\nReservation status: ${r.status}.`;
}
function changeText(state, res, leg, r) {
  return `Your trip has been changed.\n\nReservation number: ${res.id}\nNew itinerary:\n${legLine(state, leg, res.passengers)}\n\n${res.payMethod === 'points' ? `Points ${r.netPoints >= 0 ? 'charged' : 'returned'}: ${Math.abs(r.netPoints).toLocaleString()}` : `Amount charged: ${money(r.chargeCents)}\nChange fee: ${money(r.feeCents)}\nCredit: ${money(r.creditCents)}${r.creditTo ? ` (${r.creditTo === 'card' ? 'refunded to card' : `eVoucher ${r.voucherCode}`})` : ''}`}`;
}

export { productLabel, getRun, segment, PAX_ORDER };

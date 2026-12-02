// Inventory, seat maps, fare buckets, passenger discounts and points pricing.
import { STATION, SERVICES, HOLIDAY_PEAKS, segment } from './data.js';
import { hash01, dow, dayDiff } from './util.js';

export const POINT_VALUE_CENTS = 2.9; // one Railwick Rewards point is worth 2.9 cents when redeemed
export const EARN_PER_DOLLAR = 2; // points earned per dollar of fare paid by card or eVoucher
export const CHANGE_CANCEL_FEE_RATE = 0.25;
export const MAX_PASSENGERS = 8;

export const FARES = {
  SAVER: {
    code: 'SAVER',
    label: 'Saver',
    summary: 'Lowest price. Non-refundable.',
    rules: [
      'Cancel before departure: 25% of the fare is kept as a fee; the rest is returned as an eVoucher (no refund to card).',
      'Fares paid with points: 25% of the points are forfeited; the rest are returned to your account.',
      'Changes before departure: 25% change fee plus any fare difference. A lower new fare is returned as an eVoucher.',
      'Passenger discounts (senior, student, veteran, disability) do not apply. Children still travel at 50% off.',
      'No-show or after departure: fare is forfeited.',
    ],
  },
  VALUE: {
    code: 'VALUE',
    label: 'Value',
    summary: 'Change for free. Refundable with a 25% fee.',
    rules: [
      'Cancel before departure: refund to the original payment minus a 25% fee, or take the full amount as an eVoucher with no fee.',
      'Fares paid with points: points are returned in full.',
      'Changes before departure: no change fee; pay any fare difference. A lower new fare is returned as an eVoucher.',
      'Passenger discounts apply.',
      'No-show or after departure: fare is forfeited.',
    ],
  },
  FLEX: {
    code: 'FLEX',
    label: 'Flex',
    summary: 'Fully refundable. Change for free.',
    rules: [
      'Cancel before departure: full refund to the original payment (card to card, points to points, eVoucher amounts as a new eVoucher).',
      'Changes before departure: no change fee; pay any fare difference. A lower new fare is refunded to the original card.',
      'Passenger discounts apply.',
      'No-show or after departure: fare is forfeited.',
    ],
  },
};
export const COMMON_RULES = [
  'Any reservation can be cancelled for a full refund within 24 hours of booking if the train has not departed.',
  'If Railwick cancels your train, you can cancel for a full refund to the original payment or change to another train with no fee and no fare difference.',
  'Add-ons (pets, bicycles) are refunded to the original payment when the trip segment is cancelled before departure.',
];

// Which fare products each class sells, and the label shown on the page.
export const PRODUCTS = {
  REG: { coach: ['SAVER', 'VALUE', 'FLEX'], business: ['VALUE', 'FLEX'] },
  EXP: { business: ['SAVER', 'VALUE', 'FLEX'], first: ['FLEX'] },
};
export const CLASS_LABEL = { coach: 'Coach', business: 'Business', first: 'First Class' };
export function productLabel(cls, fare) {
  if (cls === 'first') return 'First Class';
  return `${CLASS_LABEL[cls]} ${FARES[fare].label}`;
}

export const PAX_TYPES = {
  adult: { label: 'Adult', ages: '13–64', discount: 0, seat: true },
  senior: { label: 'Senior', ages: '65+', discount: 0.1, seat: true },
  student: { label: 'Student', ages: '17–25, valid student ID', discount: 0.15, seat: true },
  veteran: { label: 'Veteran', ages: 'Valid veteran ID', discount: 0.1, seat: true },
  disability: { label: 'Passenger with a disability', ages: 'Any age', discount: 0.1, seat: true },
  child: { label: 'Child', ages: '2–12', discount: 0.5, seat: true, saverDiscount: true },
  infant: { label: 'Infant', ages: 'Under 2, on lap', discount: 1, seat: false, saverDiscount: true },
};
export const PAX_ORDER = ['adult', 'senior', 'student', 'veteran', 'disability', 'child', 'infant'];

export const ADDONS = {
  pet: { label: 'Pet in carrier', price: 2900, perRun: 5, note: 'Cats and dogs up to 20 lbs combined with carrier. Coach on Northeast Regional only, trips of 7 hours or less. One pet per passenger.' },
  bike: { label: 'Bicycle (trainside)', price: 2000, perRun: 4, note: 'Full-size bicycle, reserved space. Northeast Regional only.' },
};

// ---------- seat maps ----------
const LAYOUT = {
  business: { cars: [2, 3, 4, 5], rows: 15, letters: ['A', 'C', 'D', 'F'], window: ['A', 'F'], tables: [7, 8] },
  first: { cars: [1], rows: 11, letters: ['A', 'C', 'D'], window: ['A', 'D'], tables: [3, 4, 9, 10] },
};
export function seatLayout(cls) {
  return LAYOUT[cls];
}
export function allSeats(cls) {
  const L = LAYOUT[cls];
  const out = [];
  for (const car of L.cars)
    for (let r = 1; r <= L.rows; r++)
      for (const l of L.letters)
        out.push({ id: `${car}-${r}${l}`, car, row: r, letter: l, window: L.window.includes(l), table: L.tables.includes(r) });
  return out;
}

// ---------- background demand ----------
export function bgLoad(state, run, cls) {
  const today = state.clock.slice(0, 10);
  const depMin = run.stops[0].dep;
  const d = dow(run.day);
  const weekend = d === 0 || d === 6;
  const peak = (depMin >= 360 && depMin <= 540) || (depMin >= 900 && depMin <= 1080);
  let base = weekend ? 0.55 : peak ? 0.82 : 0.6;
  if (d === 5 || d === 0) base += 0.08;
  if (HOLIDAY_PEAKS.has(run.day)) base += 0.28;
  if (cls !== 'coach') base -= 0.06;
  const out = dayDiff(today, run.day);
  const f = out <= 1 ? 1 : out <= 6 ? 0.9 : out <= 13 ? 0.78 : out <= 29 ? 0.62 : 0.45;
  const noise = (hash01(`${state.seed}:${run.id}:${cls}`) - 0.5) * 0.3;
  return Math.max(0.04, Math.min(1, base * f + noise));
}

function bgTakenSet(state, run, cls) {
  const load = bgLoad(state, run, cls);
  const set = new Set();
  for (const s of allSeats(cls)) if (hash01(`${state.seed}:${run.id}:seat:${s.id}`) < load) set.add(s.id);
  return set;
}

// Seats held by reservations in this environment (excluding infants), optionally ignoring one leg.
export function bookedOnRun(state, runIdStr, cls, ignoreLegId) {
  let count = 0;
  const seats = new Set();
  let pets = 0;
  let bikes = 0;
  for (const r of Object.values(state.reservations)) {
    for (const leg of r.legs) {
      if (leg.status !== 'active' || leg.runId !== runIdStr || leg.id === ignoreLegId) continue;
      for (const a of leg.addons || []) {
        if (a.type === 'pet') pets++;
        if (a.type === 'bike') bikes++;
      }
      if (leg.cls !== cls) continue;
      r.passengers.forEach((p, i) => {
        if (PAX_TYPES[p.type].seat) {
          count++;
          if (leg.seats && leg.seats[i]) seats.add(leg.seats[i]);
        }
      });
    }
  }
  return { count, seats, pets, bikes };
}

export function inventory(state, run, cls, ignoreLegId) {
  const cap = run.svc.capacity[cls];
  const booked = bookedOnRun(state, run.id, cls, ignoreLegId);
  let bgTaken;
  let bgSeats = null;
  if (run.svc.seatSelection.includes(cls)) {
    bgSeats = bgTakenSet(state, run, cls);
    bgTaken = bgSeats.size;
  } else {
    bgTaken = Math.round(bgLoad(state, run, cls) * cap);
  }
  const ev = state.runEvents[run.id];
  const cancelled = !!(ev && ev.cancelled);
  const left = cancelled ? 0 : Math.max(0, cap - bgTaken - booked.count);
  return { cap, left, load: Math.min(1, (bgTaken + booked.count) / cap), bgSeats, booked, cancelled };
}

export function seatMap(state, run, cls, ignoreLegId) {
  if (!run.svc.seatSelection.includes(cls)) return null;
  const inv = inventory(state, run, cls, ignoreLegId);
  return allSeats(cls).map((s) => ({ ...s, taken: inv.bgSeats.has(s.id) || inv.booked.seats.has(s.id) }));
}

// ---------- fares ----------
function baseValueCents(run, cls, miles) {
  if (run.svc.code === 'REG') {
    const coach = 15 + 0.3 * miles;
    return Math.round((cls === 'coach' ? coach : coach * 1.65) * 100);
  }
  const biz = 28 + 0.5 * miles;
  return Math.round((cls === 'business' ? biz : biz * 1.85) * 100);
}
function demandMult(load, daysOut) {
  let m = load < 0.35 ? 1 : load < 0.6 ? 1.15 : load < 0.8 ? 1.35 : 1.7;
  if (daysOut <= 1) m *= 1.1;
  return m;
}
const FARE_FACTOR = { SAVER: 0.72, VALUE: 1, FLEX: 1.45 };
const FARE_CUTOFF = { SAVER: 0.55, VALUE: 0.85, FLEX: 1.01 };
const dollars = (c) => Math.round(c / 100) * 100;

// Per-adult fare options for one class on one segment.
export function classFares(state, run, cls, from, to, ignoreLegId) {
  const seg = segment(run, from, to);
  if (!seg || !run.svc.classes.includes(cls)) return null;
  const inv = inventory(state, run, cls, ignoreLegId);
  const daysOut = dayDiff(state.clock.slice(0, 10), run.day);
  const v = baseValueCents(run, cls, seg.miles) * demandMult(inv.load, daysOut);
  const options = PRODUCTS[run.svc.code][cls].map((fare) => {
    const factor = cls === 'first' ? 1 : FARE_FACTOR[fare];
    return {
      fare,
      label: productLabel(cls, fare),
      adultCents: dollars(v * factor),
      available: inv.left > 0 && inv.load < FARE_CUTOFF[fare],
    };
  });
  // points are priced from the Value fare of the class (or the only fare it sells)
  const basis = options.find((o) => o.fare === 'VALUE') || options[options.length - 1];
  return { cls, label: CLASS_LABEL[cls], seatsLeft: inv.left, cancelled: inv.cancelled, options, pointsBasisCents: basis.adultCents };
}

export function paxFareCents(adultCents, fare, type) {
  const t = PAX_TYPES[type];
  if (type === 'infant') return 0;
  const applies = fare !== 'SAVER' || t.saverDiscount;
  return applies ? Math.round(adultCents * (1 - t.discount)) : adultCents;
}

export function paxPoints(classInfo, fare, type) {
  if (type === 'infant') return 0;
  const chosen = classInfo.options.find((o) => o.fare === fare);
  const basisAdult = Math.max(classInfo.pointsBasisCents, chosen.adultCents);
  const basis = paxFareCents(basisAdult, fare === 'SAVER' ? 'VALUE' : fare, type);
  return Math.ceil(basis / POINT_VALUE_CENTS / 10) * 10;
}

export function lowestAvailable(classInfo) {
  const av = classInfo.options.filter((o) => o.available);
  return av.length ? Math.min(...av.map((o) => o.adultCents)) : null;
}

export function stationLabel(code) {
  const s = STATION[code];
  return s ? `${s.city}, ${s.state} – ${s.name} (${code})` : code;
}

export { SERVICES };

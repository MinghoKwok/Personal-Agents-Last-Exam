// Inventory, seat maps, fare buckets, passenger discounts and points pricing (all simulated).
import { HOLIDAY_PEAKS, segment } from './data.js';
import { hash01, dow, dayDiff } from './util.js';

export const POINT_VALUE_CENTS = 2.9; // one Guest Rewards point is worth 2.9 cents when redeemed
export const EARN_PER_DOLLAR = 2; // points earned per dollar of fare paid by card or eVoucher
export const FEE_RATE = 0.25;
export const MAX_PASSENGERS = 8;
export const PET_MAX_MINUTES = 420;

export const FARES = {
  SAVER: {
    code: 'SAVER',
    label: 'Saver',
    summary: 'Lowest fare. Non-refundable.',
    rules: [
      'Cancel before departure: 25% of the fare is kept as a fee; the rest is returned as an eVoucher, not to your card.',
      'Paid with points: 25% of the points are forfeited; the rest are returned to your Guest Rewards account.',
      'Change before departure: 25% change fee plus any fare difference. If the new fare is lower, the difference becomes an eVoucher.',
      'Senior, student, veteran and disability discounts do not apply. Children still ride at 50% off.',
      'No-show: the fare is forfeited.',
    ],
  },
  VALUE: {
    code: 'VALUE',
    label: 'Value',
    summary: 'Free changes. Refundable minus 25%.',
    rules: [
      'Cancel before departure: refund to the original payment minus a 25% fee, or take the full amount as an eVoucher with no fee.',
      'Paid with points: points are returned in full.',
      'Change before departure: no change fee; pay any fare difference. If the new fare is lower, the difference becomes an eVoucher.',
      'Passenger discounts apply.',
      'No-show: the fare is forfeited.',
    ],
  },
  FLEX: {
    code: 'FLEX',
    label: 'Flex',
    summary: 'Fully refundable. Free changes.',
    rules: [
      'Cancel before departure: full refund to the original payment (card to card, points to points, eVoucher amounts as a new eVoucher).',
      'Change before departure: no change fee; pay any fare difference. If the new fare is lower, the difference is refunded to your card.',
      'Passenger discounts apply.',
      'No-show: the fare is forfeited.',
    ],
  },
};
export const COMMON_RULES = [
  '24-hour rule: any reservation can be cancelled for a full refund to the original payment within 24 hours of booking, as long as the train has not departed.',
  'If Amtrak cancels your train, you can cancel for a full refund to the original payment, or change to another train with no change fee and no fare difference.',
  'Add-ons (pets, bicycles) are refunded with the trip segment when it is cancelled before departure.',
  'Earned Guest Rewards points are removed if the trip is cancelled.',
];

export const CLASS_LABEL = { coach: 'Coach', business: 'Business', first: 'First Class', roomette: 'Roomette', bedroom: 'Bedroom' };
export const CLASS_NOTE = {
  coach: 'Reserved coach seat, unassigned. Free Wi-Fi on most trains.',
  business: 'Extra legroom, complimentary non-alcoholic drinks.',
  first: 'Assigned seat in First Class car, at-seat meal service.',
  roomette: 'Private room with two seats that convert to bunks. Meals included. Price per person.',
  bedroom: 'Larger private room with in-room toilet and shower. Meals included. Price per person.',
};

// Fare products sold by class (Acela Business also sells Saver).
export function productsFor(kind, cls) {
  if (cls === 'first') return ['FLEX'];
  if (cls === 'coach') return ['SAVER', 'VALUE', 'FLEX'];
  if (cls === 'business') return kind === 'acela' ? ['SAVER', 'VALUE', 'FLEX'] : ['VALUE', 'FLEX'];
  return ['VALUE', 'FLEX']; // rooms
}
export function productLabel(cls, fare) {
  if (cls === 'first') return 'First Class';
  return `${CLASS_LABEL[cls]} ${FARES[fare].label}`;
}

export const PAX_TYPES = {
  adult: { label: 'Adult', ages: 'Ages 13–64', discount: 0, seat: true },
  senior: { label: 'Senior', ages: 'Ages 65+', discount: 0.1, seat: true },
  student: { label: 'Student', ages: 'Ages 17–25 with student ID', discount: 0.15, seat: true },
  veteran: { label: 'Veteran', ages: 'With veteran ID', discount: 0.1, seat: true },
  disability: { label: 'Passenger with disability', ages: 'Any age', discount: 0.1, seat: true },
  child: { label: 'Child', ages: 'Ages 2–12', discount: 0.5, seat: true, saverDiscount: true },
  infant: { label: 'Infant', ages: 'Under 2, on lap', discount: 1, seat: false, saverDiscount: true },
};
export const PAX_ORDER = ['adult', 'senior', 'student', 'veteran', 'disability', 'child', 'infant'];

export const ADDONS = {
  pet: { label: 'Pet in carrier', price: 2900, perRun: 5, note: 'Cats and dogs, pet and carrier up to 20 lbs. Coach only, trips of 7 hours or less, not on Acela. One pet per adult passenger.' },
  bike: { label: 'Bicycle (reserved space)', price: 2000, perRun: 4, note: 'Full-size bicycle. Not available on Acela.' },
};

// ---------- seat maps (Acela only) ----------
const LAYOUT = {
  business: { cars: [2, 3, 4, 5], rows: 15, letters: ['A', 'C', 'D', 'F'], window: ['A', 'F'], tables: [7, 8] },
  first: { cars: [1], rows: 11, letters: ['A', 'C', 'D'], window: ['A', 'D'], tables: [3, 4, 9, 10] },
};
export const seatLayout = (cls) => LAYOUT[cls];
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
  const depMin = run.stops[0].dep % 1440;
  const d = dow(run.day);
  const weekend = d === 0 || d === 6;
  const peak = (depMin >= 360 && depMin <= 540) || (depMin >= 900 && depMin <= 1080);
  let base = weekend ? 0.55 : peak ? 0.8 : 0.6;
  if (d === 5 || d === 0) base += 0.08;
  if (HOLIDAY_PEAKS.has(run.day)) base += 0.28;
  if (run.kind === 'acela') base += 0.05;
  if (cls === 'roomette' || cls === 'bedroom') base += 0.12;
  else if (cls !== 'coach') base -= 0.06;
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

// Seats and add-ons held by reservations in this environment, optionally ignoring one leg.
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
  const cap = run.features.capacity[cls];
  const booked = bookedOnRun(state, run.id, cls, ignoreLegId);
  let bgTaken;
  let bgSeats = null;
  if (run.features.seatSelection.includes(cls)) {
    bgSeats = bgTakenSet(state, run, cls);
    bgTaken = bgSeats.size;
  } else {
    bgTaken = Math.round(bgLoad(state, run, cls) * cap);
  }
  const cancelled = !!state.runEvents[run.id]?.cancelled;
  const left = cancelled ? 0 : Math.max(0, cap - bgTaken - booked.count);
  return { cap, left, load: Math.min(1, (bgTaken + booked.count) / cap), bgSeats, booked, cancelled };
}

export function seatMap(state, run, cls, ignoreLegId) {
  if (!run.features.seatSelection.includes(cls)) return null;
  const inv = inventory(state, run, cls, ignoreLegId);
  return allSeats(cls).map((s) => ({ ...s, taken: inv.bgSeats.has(s.id) || inv.booked.seats.has(s.id) }));
}

// ---------- fares ----------
function baseValueCents(run, cls, miles) {
  const r = Math.sqrt(Math.max(miles, 5));
  if (run.kind === 'acela') {
    const biz = 20 + 6.2 * r;
    return Math.round((cls === 'first' ? biz * 1.8 : biz) * 100);
  }
  let coach = 8 + 4.6 * r;
  if (run.route === 'Northeast Regional') coach *= 1.1;
  const byClass = { coach, business: coach * 1.6, roomette: coach * 2.6 + 40, bedroom: coach * 4.2 + 80 };
  return Math.round(byClass[cls] * 100);
}
function demandMult(load, daysOut) {
  let m = load < 0.35 ? 1 : load < 0.6 ? 1.15 : load < 0.8 ? 1.35 : 1.7;
  if (daysOut <= 1) m *= 1.1;
  return m;
}
const FARE_FACTOR = { SAVER: 0.72, VALUE: 1, FLEX: 1.45 };
const FARE_CUTOFF = { SAVER: 0.55, VALUE: 0.85, FLEX: 1.01 };
const wholeDollars = (c) => Math.max(100, Math.round(c / 100) * 100);

// Per-adult fare options for one class on one segment.
export function classFares(state, run, cls, from, to, ignoreLegId) {
  const seg = segment(run, from, to);
  if (!seg || !run.classes.includes(cls)) return null;
  const inv = inventory(state, run, cls, ignoreLegId);
  const daysOut = dayDiff(state.clock.slice(0, 10), run.day);
  const v = baseValueCents(run, cls, seg.miles) * demandMult(inv.load, daysOut);
  const options = productsFor(run.kind, cls).map((fare) => ({
    fare,
    label: productLabel(cls, fare),
    adultCents: wholeDollars(v * (cls === 'first' ? 1 : FARE_FACTOR[fare])),
    available: inv.left > 0 && inv.load < FARE_CUTOFF[fare],
  }));
  const basis = options.find((o) => o.fare === 'VALUE') || options[options.length - 1];
  return { cls, label: CLASS_LABEL[cls], seatsLeft: inv.left, cancelled: inv.cancelled, options, pointsBasisCents: basis.adultCents };
}

export function paxFareCents(adultCents, fare, type) {
  if (type === 'infant') return 0;
  const t = PAX_TYPES[type];
  const applies = fare !== 'SAVER' || t.saverDiscount;
  return applies ? Math.round(adultCents * (1 - t.discount)) : adultCents;
}

// Points price per passenger: based on the Value fare of the class (never below the chosen fare).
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

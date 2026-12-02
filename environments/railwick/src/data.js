// Static network catalog: stations, services, train definitions and the timetable.
// Station names and corridor geography are public facts; timetables, train numbers
// and fares are synthetic.
import { addDays, dow, toMin, hash01 } from './util.js';

export const CATALOG_VERSION = '2026.12-a';
export const SERVICE_START = '2026-12-01';
export const SERVICE_END = '2027-02-28';

// mile = route miles from Washington, used for travel time and fare distance.
export const STATIONS = [
  { code: 'WAS', name: 'Washington Union Station', city: 'Washington', state: 'DC', mile: 0, address: '50 Massachusetts Ave NE, Washington, DC 20002' },
  { code: 'BAL', name: 'Baltimore Penn Station', city: 'Baltimore', state: 'MD', mile: 40, address: '1515 N Charles St, Baltimore, MD 21201' },
  { code: 'WIL', name: 'Wilmington Station', city: 'Wilmington', state: 'DE', mile: 110, address: '100 S French St, Wilmington, DE 19801' },
  { code: 'PHL', name: 'Philadelphia 30th Street Station', city: 'Philadelphia', state: 'PA', mile: 135, address: '2955 Market St, Philadelphia, PA 19104' },
  { code: 'NWK', name: 'Newark Penn Station', city: 'Newark', state: 'NJ', mile: 216, address: 'Raymond Plaza W, Newark, NJ 07102' },
  { code: 'NYP', name: 'New York Penn Station', city: 'New York', state: 'NY', mile: 226, address: '351 W 31st St, New York, NY 10001' },
  { code: 'STM', name: 'Stamford Station', city: 'Stamford', state: 'CT', mile: 259, address: '30 S State St, Stamford, CT 06901' },
  { code: 'NHV', name: 'New Haven Union Station', city: 'New Haven', state: 'CT', mile: 298, address: '50 Union Ave, New Haven, CT 06519' },
  { code: 'PVD', name: 'Providence Station', city: 'Providence', state: 'RI', mile: 413, address: '100 Gaspee St, Providence, RI 02903' },
  { code: 'BOS', name: 'Boston South Station', city: 'Boston', state: 'MA', mile: 457, address: '700 Atlantic Ave, Boston, MA 02110' },
];
export const STATION = Object.fromEntries(STATIONS.map((s) => [s.code, s]));
const ORDER = STATIONS.map((s) => s.code);

export const CLASSES = {
  coach: { label: 'Coach', seatSelection: false },
  business: { label: 'Business', seatSelection: false },
  first: { label: 'First Class', seatSelection: true },
};

export const SERVICES = {
  REG: {
    code: 'REG',
    name: 'Northeast Regional',
    stops: ORDER,
    minPerMileSouth: 0.95, // south of New York
    minPerMileNorth: 1.05,
    dwell: 3,
    classes: ['coach', 'business'],
    capacity: { coach: 280, business: 50 },
    seatSelection: [], // unreserved seating
    petsAllowed: true,
    bikesAllowed: true,
    amenities: ['Free Wi-Fi', 'Café car', 'Quiet car', 'Power outlets', 'Checked baggage at major stations'],
  },
  EXP: {
    code: 'EXP',
    name: 'Railwick Express',
    stops: ['WAS', 'BAL', 'WIL', 'PHL', 'NYP', 'STM', 'NHV', 'PVD', 'BOS'],
    minPerMileSouth: 0.7,
    minPerMileNorth: 0.85,
    dwell: 2,
    classes: ['business', 'first'],
    capacity: { business: 240, first: 33 },
    seatSelection: ['business', 'first'],
    petsAllowed: false,
    bikesAllowed: false,
    amenities: ['Free Wi-Fi', 'Café car', 'Quiet car', 'Power outlets', 'Assigned seats', 'At-seat meal in First Class'],
  },
};

// Train definitions. NB = toward Boston (even numbers), SB = toward Washington (odd).
// weekday: true -> runs Monday to Friday only.
export const TRAINS = [
  // Northbound Regional
  { no: '150', svc: 'REG', from: 'WAS', to: 'BOS', dep: '05:10', weekday: true },
  { no: '152', svc: 'REG', from: 'WAS', to: 'BOS', dep: '07:00' },
  { no: '154', svc: 'REG', from: 'WAS', to: 'BOS', dep: '09:15' },
  { no: '156', svc: 'REG', from: 'WAS', to: 'BOS', dep: '11:20' },
  { no: '158', svc: 'REG', from: 'WAS', to: 'BOS', dep: '13:30' },
  { no: '160', svc: 'REG', from: 'WAS', to: 'NYP', dep: '15:40' },
  { no: '162', svc: 'REG', from: 'WAS', to: 'NYP', dep: '17:35' },
  { no: '164', svc: 'REG', from: 'WAS', to: 'NYP', dep: '19:50' },
  { no: '166', svc: 'REG', from: 'NYP', to: 'BOS', dep: '06:15' },
  { no: '168', svc: 'REG', from: 'NYP', to: 'BOS', dep: '16:10' },
  // Northbound Express
  { no: '2150', svc: 'EXP', from: 'WAS', to: 'BOS', dep: '06:00', weekday: true },
  { no: '2152', svc: 'EXP', from: 'WAS', to: 'BOS', dep: '08:00' },
  { no: '2154', svc: 'EXP', from: 'WAS', to: 'BOS', dep: '11:00' },
  { no: '2156', svc: 'EXP', from: 'WAS', to: 'BOS', dep: '14:00' },
  { no: '2158', svc: 'EXP', from: 'WAS', to: 'BOS', dep: '17:00' },
  // Southbound Regional
  { no: '151', svc: 'REG', from: 'BOS', to: 'WAS', dep: '05:30', weekday: true },
  { no: '153', svc: 'REG', from: 'BOS', to: 'WAS', dep: '07:20' },
  { no: '155', svc: 'REG', from: 'BOS', to: 'WAS', dep: '09:40' },
  { no: '157', svc: 'REG', from: 'BOS', to: 'WAS', dep: '11:45' },
  { no: '159', svc: 'REG', from: 'BOS', to: 'WAS', dep: '13:55' },
  { no: '161', svc: 'REG', from: 'BOS', to: 'NYP', dep: '15:50' },
  { no: '163', svc: 'REG', from: 'BOS', to: 'NYP', dep: '18:00' },
  { no: '165', svc: 'REG', from: 'NYP', to: 'WAS', dep: '06:20' },
  { no: '167', svc: 'REG', from: 'NYP', to: 'WAS', dep: '17:05' },
  { no: '169', svc: 'REG', from: 'NYP', to: 'WAS', dep: '20:00' },
  // Southbound Express
  { no: '2151', svc: 'EXP', from: 'BOS', to: 'WAS', dep: '05:45', weekday: true },
  { no: '2153', svc: 'EXP', from: 'BOS', to: 'WAS', dep: '08:15' },
  { no: '2155', svc: 'EXP', from: 'BOS', to: 'WAS', dep: '11:15' },
  { no: '2157', svc: 'EXP', from: 'BOS', to: 'WAS', dep: '14:15' },
  { no: '2159', svc: 'EXP', from: 'BOS', to: 'WAS', dep: '17:15' },
];
export const TRAIN = Object.fromEntries(TRAINS.map((t) => [t.no, t]));

// Stop list with arrival/departure minutes after midnight on the run date.
function buildStops(t) {
  const svc = SERVICES[t.svc];
  const north = ORDER.indexOf(t.to) > ORDER.indexOf(t.from);
  const i0 = ORDER.indexOf(t.from);
  const i1 = ORDER.indexOf(t.to);
  const codes = svc.stops.filter((c) => {
    const i = ORDER.indexOf(c);
    return north ? i >= i0 && i <= i1 : i <= i0 && i >= i1;
  });
  if (!north) codes.reverse();
  const stops = [];
  let clock = toMin(t.dep);
  codes.forEach((c, k) => {
    if (k > 0) {
      const a = STATION[codes[k - 1]].mile;
      const b = STATION[c].mile;
      let run = 0;
      // split the hop at New York (mile 226) for the slower northern section
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const south = Math.max(0, Math.min(hi, 226) - lo);
      const northM = Math.max(0, hi - Math.max(lo, 226));
      run = south * svc.minPerMileSouth + northM * svc.minPerMileNorth;
      clock += Math.round(run);
      // round arrivals to the minute, keep a little deterministic jitter
      clock += Math.floor(hash01(`${t.no}:${c}`) * 3);
    }
    const arr = clock;
    const dep = k === 0 || k === codes.length - 1 ? clock : clock + svc.dwell;
    stops.push({ code: c, arr: k === 0 ? null : arr, dep: k === codes.length - 1 ? null : dep });
    clock = dep;
  });
  return stops;
}
const STOPS = Object.fromEntries(TRAINS.map((t) => [t.no, buildStops(t)]));
export const stopsFor = (no) => STOPS[no];

export function runsOn(t, day) {
  if (day < SERVICE_START || day > SERVICE_END) return false;
  if (day === '2026-12-25' && t.dep >= '15:00') return false; // reduced Christmas Day service
  if (t.weekday) {
    const d = dow(day);
    if (d === 0 || d === 6) return false;
  }
  return true;
}

export const runId = (no, day) => `${no}-${day}`;
export function parseRunId(id) {
  const m = /^(\d+)-(\d{4}-\d{2}-\d{2})$/.exec(id || '');
  if (!m || !TRAIN[m[1]] || !runsOn(TRAIN[m[1]], m[2])) return null;
  return getRun(m[1], m[2]);
}
export function getRun(no, day) {
  const t = TRAIN[no];
  return { id: runId(no, day), no, day, train: t, svc: SERVICES[t.svc], stops: STOPS[no] };
}

// Origin/destination segment of a run, or null if the run does not serve it in order.
export function segment(run, from, to) {
  const i = run.stops.findIndex((s) => s.code === from);
  const j = run.stops.findIndex((s) => s.code === to);
  if (i < 0 || j < 0 || j <= i) return null;
  const dep = run.stops[i].dep;
  const arr = run.stops[j].arr;
  return {
    from,
    to,
    dep,
    arr,
    duration: arr - dep,
    miles: Math.abs(STATION[to].mile - STATION[from].mile),
    stopsBetween: j - i - 1,
    stopCodes: run.stops.slice(i, j + 1).map((s) => s.code),
  };
}

export function runsForDay(day) {
  return TRAINS.filter((t) => runsOn(t, day)).map((t) => getRun(t.no, day));
}

export function allServiceDays() {
  const out = [];
  for (let d = SERVICE_START; d <= SERVICE_END; d = addDays(d, 1)) out.push(d);
  return out;
}

export const HOLIDAY_PEAKS = new Set([
  '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23',
  '2026-12-26', '2026-12-27', '2026-12-28', '2027-01-01', '2027-01-02', '2027-01-03',
  '2027-01-15', '2027-01-18', '2027-02-12', '2027-02-15',
]);

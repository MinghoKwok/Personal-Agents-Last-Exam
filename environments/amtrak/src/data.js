// Network catalog loaded from catalog.json (built from Amtrak's public GTFS feed by
// scripts/build_catalog.py). Stop times are minutes after midnight Eastern time on the
// run day (the day the train leaves its first station) and may exceed 1440 for
// overnight trains. Each station has a fixed winter offset from Eastern time.
import { readFileSync } from 'node:fs';
import { addDays, stampAddMinutes } from './util.js';

const CATALOG = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url), 'utf8'));
export const CATALOG_VERSION = CATALOG.version;
export const CATALOG_SOURCE = CATALOG.source;
export const SERVICE_START = CATALOG.window.start;
export const SERVICE_END = CATALOG.window.end;
const DISPLAY = JSON.parse(readFileSync(new URL('./station_names.json', import.meta.url), 'utf8'));
for (const [code, st] of Object.entries(CATALOG.stations)) {
  st.gtfsName = st.name;
  if (DISPLAY[code]) st.name = DISPLAY[code];
}
export const STATION = CATALOG.stations;
export const ROUTES = CATALOG.routes;

export const STATION_LIST = Object.entries(STATION)
  .map(([code, s]) => ({ code, ...s }))
  .sort((a, b) => a.name.localeCompare(b.name));

export const TZ_ABBR = {
  'America/New_York': 'ET', 'America/Toronto': 'ET', 'America/Chicago': 'CT', 'America/Denver': 'MT',
  'America/Phoenix': 'MST', 'America/Los_Angeles': 'PT', 'America/Vancouver': 'PT',
};
export const tzAbbr = (code) => TZ_ABBR[STATION[code]?.tz] || 'ET';

// Capacity per class (passengers) and features by route kind.
export const KIND = {
  acela: { capacity: { business: 240, first: 33 }, seatSelection: ['business', 'first'], pets: false, bikes: false },
  corridor: { capacity: { coach: 280, business: 50 }, seatSelection: [], pets: true, bikes: true },
  longdistance: { capacity: { coach: 220, roomette: 28, bedroom: 10 }, seatSelection: [], pets: true, bikes: true },
};

// train number -> { info, dayToVariant: Map }
const TRAINS = new Map();
const BY_STATION = new Map(); // station -> Set(train no)
for (const t of CATALOG.trains) {
  const dayToVariant = new Map();
  t.variants.forEach((v, i) => {
    for (const d of v.days) if (!dayToVariant.has(d)) dayToVariant.set(d, i);
    for (const s of v.stops) {
      if (!BY_STATION.has(s[0])) BY_STATION.set(s[0], new Set());
      BY_STATION.get(s[0]).add(t.no);
    }
  });
  TRAINS.set(t.no, { ...t, dayToVariant });
}
export const TRAIN_NUMBERS = [...TRAINS.keys()];
export const trainInfo = (no) => TRAINS.get(String(no)) || null;

export const runId = (no, day) => `${no}-${day}`;

export function getRun(no, day) {
  const t = TRAINS.get(String(no));
  if (!t) return null;
  const vi = t.dayToVariant.get(day);
  if (vi === undefined) return null;
  const route = ROUTES[t.route];
  return {
    id: runId(t.no, day),
    no: t.no,
    day,
    route: t.route,
    headsign: t.headsign,
    kind: route.kind,
    classes: route.classes,
    features: KIND[route.kind],
    stops: t.variants[vi].stops.map(([code, arr, dep, pickup, dropoff]) => ({ code, arr, dep, pickup: !!pickup, dropoff: !!dropoff })),
  };
}

export function parseRunId(id) {
  const m = /^(\d+)-(\d{4}-\d{2}-\d{2})$/.exec(id || '');
  return m ? getRun(m[1], m[2]) : null;
}

// Eastern-time stamp of a minute offset within a run.
export const etStamp = (run, min) => stampAddMinutes(`${run.day}T00:00`, min);
// Local wall-clock stamp at a station.
export const localStamp = (run, min, code) => stampAddMinutes(`${run.day}T00:00`, min + (STATION[code]?.offset || 0));

function milesBetween(a, b) {
  const A = STATION[a];
  const B = STATION[b];
  const R = 3958.8;
  const toR = (x) => (x * Math.PI) / 180;
  const dLat = toR(B.lat - A.lat);
  const dLon = toR(B.lon - A.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(A.lat)) * Math.cos(toR(B.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Rail distance along the stop sequence (sum of hops, with a small circuity factor).
function routeMiles(stops, i, j) {
  let m = 0;
  for (let k = i; k < j; k++) m += milesBetween(stops[k].code, stops[k + 1].code);
  return Math.round(m * 1.12);
}

// Origin/destination segment of a run, or null if not served in that order.
export function segment(run, from, to) {
  const i = run.stops.findIndex((s) => s.code === from);
  if (i < 0) return null;
  const j = run.stops.findIndex((s, k) => k > i && s.code === to);
  if (j < 0 || !run.stops[i].pickup || !run.stops[j].dropoff) return null;
  const dep = run.stops[i].dep;
  const arr = run.stops[j].arr;
  const depLocal = localStamp(run, dep, from);
  const arrLocal = localStamp(run, arr, to);
  return {
    from,
    to,
    dep,
    arr,
    depET: etStamp(run, dep),
    arrET: etStamp(run, arr),
    depLocal,
    arrLocal,
    duration: arr - dep,
    miles: routeMiles(run.stops, i, j),
    stopsBetween: j - i - 1,
    stopCodes: run.stops.slice(i, j + 1).map((s) => s.code),
  };
}

// All runs that leave `from` on local date `day` and reach `to`.
export function searchRuns(from, to, day) {
  const a = BY_STATION.get(from);
  const b = BY_STATION.get(to);
  if (!a || !b || from === to) return [];
  const out = [];
  for (const no of a) {
    if (!b.has(no)) continue;
    // the run day can be up to 3 days before the local departure day for long trips
    for (let back = 0; back <= 3; back++) {
      const runDay = addDays(day, -back);
      const run = getRun(no, runDay);
      if (!run) continue;
      const seg = segment(run, from, to);
      if (seg && seg.depLocal.slice(0, 10) === day) out.push({ run, seg });
    }
  }
  return out.sort((x, y) => (x.seg.depLocal < y.seg.depLocal ? -1 : x.seg.depLocal > y.seg.depLocal ? 1 : 0));
}

// Days within the window on which any run leaves `from` for `to` (for date pickers).
export function serviceWindowContains(day) {
  return day >= SERVICE_START && day <= SERVICE_END;
}

export const HOLIDAY_PEAKS = new Set([
  '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23',
  '2026-12-26', '2026-12-27', '2026-12-28', '2027-01-01', '2027-01-02', '2027-01-03',
  '2027-01-15', '2027-01-18', '2027-02-12', '2027-02-15',
]);

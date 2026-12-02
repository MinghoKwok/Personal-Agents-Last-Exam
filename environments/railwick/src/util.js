// Small shared helpers: escaping, deterministic randomness, money and time formatting.
// All times in the environment are naive Eastern-time strings ("YYYY-MM-DD" and
// "YYYY-MM-DDTHH:MM"); they are parsed as UTC internally so no host time zone leaks in.

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Deterministic hash in [0, 1).
export function hash01(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export const money = (cents) => {
  const neg = cents < 0;
  const v = Math.abs(cents) / 100;
  return (neg ? '-$' : '$') + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
export const moneyShort = (cents) => '$' + Math.round(cents / 100).toLocaleString('en-US');
export const pts = (n) => Number(n).toLocaleString('en-US') + ' pts';

export const parseDay = (d) => new Date(d + 'T00:00:00Z');
export const dayStr = (date) => date.toISOString().slice(0, 10);
export const addDays = (d, n) => dayStr(new Date(parseDay(d).getTime() + n * 86400000));
export const dayDiff = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 86400000);
export const dow = (d) => parseDay(d).getUTCDay(); // 0 = Sunday
export const isValidDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !isNaN(parseDay(d));

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDay(d) {
  const dt = parseDay(d);
  return `${DOW[dt.getUTCDay()]}, ${MON[dt.getUTCMonth()]} ${dt.getUTCDate()}, ${dt.getUTCFullYear()}`;
}
export function fmtDayShort(d) {
  const dt = parseDay(d);
  return `${DOW[dt.getUTCDay()]} ${MON[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
}

// Minutes after midnight -> "7:05 AM"
export function fmtTime(min) {
  const m = ((min % 1440) + 1440) % 1440;
  let h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, '0');
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${mm} ${ap}`;
}
export const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const toMin = (s) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};
export function fmtDuration(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

// "YYYY-MM-DDTHH:MM" helpers for the simulated clock.
export const stamp = (day, min) => `${day}T${hhmm(min)}`;
export function stampAddMinutes(s, n) {
  const t = new Date(s + ':00Z').getTime() + n * 60000;
  return new Date(t).toISOString().slice(0, 16);
}
export const minutesBetween = (a, b) => Math.round((new Date(b + ':00Z') - new Date(a + ':00Z')) / 60000);
export function fmtStamp(s) {
  return `${fmtDayShort(s.slice(0, 10))}, ${fmtTime(toMin(s.slice(11, 16)))}`;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeCode(state, len, prefix = '') {
  // Deterministic codes derived from the seed and a counter so runs are reproducible.
  for (;;) {
    state.counter = (state.counter || 0) + 1;
    let out = '';
    for (let i = 0; i < len; i++) out += CODE_CHARS[Math.floor(hash01(`${state.seed}:${state.counter}:${i}`) * CODE_CHARS.length)];
    const code = prefix + out;
    if (!state.usedCodes) state.usedCodes = {};
    if (!state.usedCodes[code]) {
      state.usedCodes[code] = true;
      return code;
    }
  }
}

export function luhnOk(num) {
  const s = String(num).replace(/\D/g, '');
  if (s.length < 13 || s.length > 19) return false;
  let sum = 0;
  let dbl = false;
  for (let i = s.length - 1; i >= 0; i--) {
    let d = +s[i];
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

export function cardBrand(num) {
  const s = String(num);
  if (s.startsWith('4')) return 'Visa';
  if (/^5[1-5]/.test(s)) return 'Mastercard';
  if (/^3[47]/.test(s)) return 'American Express';
  if (s.startsWith('6')) return 'Discover';
  return 'Card';
}

export class UserError extends Error {
  constructor(message, code = 'invalid_request', status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

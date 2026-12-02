// HTTP server: web pages (computer-use agents), JSON API (tool-calling agents) and
// platform endpoints under /__env (reset, clock, events, state export).
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Store, listFixtures } from './store.js';
import { STATION, STATION_LIST, parseRunId, segment, CATALOG_VERSION } from './data.js';
import {
  search, quoteOrder, purchase, cancelQuote, cancelConfirm, changeQuote, changeConfirm, assignSeats, trainStatus,
  injectEvent, getReservation, reservationStatus, legState,
} from './booking.js';
import { classFares, seatMap, FARES, COMMON_RULES, PAX_TYPES, PAX_ORDER, ADDONS, MAX_PASSENGERS } from './pricing.js';
import * as V from './views.js';
import { settleRewards, buyQuote, buyPoints, sharePoints, upgradeLeg, pendingPoints } from './rewards.js';
import { UserError, isValidDay, stampAddMinutes } from './util.js';

const CSS = readFileSync(new URL('../public/styles.css', import.meta.url));

export function createServer({ fixture, seed, stateFile, adminToken } = {}) {
  const store = new Store({ fixture, seed, file: stateFile });
  const sessions = new Map();
  store.onReset(() => sessions.clear());

  // ------------------------------------------------------------ helpers
  const parseCookies = (h = '') => Object.fromEntries(h.split(';').map((c) => c.trim().split('=')).filter((x) => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
  async function readBody(req) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!raw) return {};
    if ((req.headers['content-type'] || '').includes('application/json')) {
      try {
        return JSON.parse(raw);
      } catch {
        throw new UserError('Request body is not valid JSON.', 'invalid_json');
      }
    }
    const out = {};
    for (const [k, v] of new URLSearchParams(raw)) {
      if (k in out) out[k] = [].concat(out[k], v);
      else out[k] = v;
    }
    return out;
  }
  const arr = (v) => (v === undefined || v === '' ? [] : [].concat(v));
  const send = (res, status, body, type = 'text/html; charset=utf-8', headers = {}) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...headers });
    res.end(body);
  };
  const json = (res, status, obj) => send(res, status, JSON.stringify(obj, null, 2), 'application/json; charset=utf-8');
  const redirect = (res, to, headers = {}) => {
    res.writeHead(303, { location: to, ...headers });
    res.end();
  };

  function parseStation(input) {
    const s = String(input || '').trim();
    if (!s) return null;
    const m = /\(([A-Z]{3})\)\s*$/.exec(s);
    if (m && STATION[m[1]]) return m[1];
    if (STATION[s.toUpperCase()]) return s.toUpperCase();
    const low = s.toLowerCase();
    const exact = STATION_LIST.filter((x) => x.name.toLowerCase() === low || x.gtfsName.toLowerCase() === low);
    if (exact.length === 1) return exact[0].code;
    // every word of the query must appear in the display name, GTFS name or code
    const words = low.split(/[^a-z0-9]+/).filter(Boolean);
    const hay = (x) => `${x.name} ${x.gtfsName} ${x.code}`.toLowerCase();
    const part = STATION_LIST.filter((x) => words.every((w) => hay(x).includes(w)));
    if (part.length === 1) return part[0].code;
    throw new UserError(part.length ? `"${s}" matches several stations (${part.slice(0, 5).map((x) => x.code).join(', ')}…). Pick one from the list.` : `No station matches "${s}".`, 'unknown_station');
  }

  function paxFromQuery(q) {
    const pax = {};
    let total = 0;
    for (const k of PAX_ORDER) {
      const n = Math.max(0, Math.min(MAX_PASSENGERS, parseInt(q[k] ?? (k === 'adult' && !PAX_ORDER.some((x) => q[x] !== undefined) ? 1 : 0), 10) || 0));
      if (n) pax[k] = n;
      total += n;
    }
    if (!total) throw new UserError('Choose at least one passenger.', 'no_passengers');
    if (total > MAX_PASSENGERS) throw new UserError(`A reservation can have at most ${MAX_PASSENGERS} passengers.`, 'too_many_passengers');
    const adults = PAX_ORDER.filter((k) => !['child', 'infant'].includes(k)).reduce((n, k) => n + (pax[k] || 0), 0);
    if (!adults) throw new UserError('Children and infants must travel with at least one passenger age 13 or older.', 'unaccompanied_minor');
    return pax;
  }
  const paxList = (pax) => PAX_ORDER.flatMap((k) => Array.from({ length: pax[k] || 0 }, () => ({ type: k })));

  function cartOrder(cart, payment) {
    const legs = [];
    for (const key of ['out', 'ret']) {
      const sel = cart[key];
      if (!sel) continue;
      legs.push({
        runId: sel.runId,
        from: key === 'out' ? cart.search.from : cart.search.to,
        to: key === 'out' ? cart.search.to : cart.search.from,
        cls: sel.cls,
        fare: sel.fare,
        seats: cart.seats?.[key] || {},
        addons: cart.addons?.[key] || [],
      });
    }
    const pay = payment || { method: cart.payment?.method || 'card', vouchers: cart.payment?.vouchers || [] };
    if (cart.payment?.companionCouponId) pay.companionCouponId = cart.payment.companionCouponId;
    return { legs, passengers: cart.passengers, payment: pay };
  }

  function seatLegs(cart) {
    return ['out', 'ret'].filter((k) => cart[k]).filter((k) => {
      const run = parseRunId(cart[k].runId);
      return run.features.seatSelection.includes(cart[k].cls);
    });
  }

  // ------------------------------------------------------------ API serializers
  const apiLegQuote = (l) => ({
    runId: l.runId, trainNo: l.trainNo, route: l.route, from: l.from, to: l.to, departs: l.seg.depLocal, arrives: l.seg.arrLocal,
    durationMin: l.seg.duration, cls: l.cls, fare: l.fare, product: l.product, passengerFaresCents: l.pax.map((p) => p.fareCents),
    fareCents: l.fareCents, pointsCost: l.pointsCost, seats: l.seats, addons: l.addons, addonCents: l.addonCents,
  });
  const apiQuote = (q) => ({
    passengers: q.passengers, legs: q.legs.map(apiLegQuote), method: q.method, fareCents: q.fareCents, addonCents: q.addonCents,
    pointsCost: q.pointsCost, pointsCharge: q.pointsCharge, voucherApplied: q.voucherApplied, cardCharge: q.cardCharge, pointsEarned: q.earn,
  });
  const apiRes = (state, r) => ({
    ...r,
    status: reservationStatus(state, r),
    legs: r.legs.map((l) => ({ ...l, state: legState(state, l) })),
  });
  const apiChangeQuote = (q) => ({ ...q, newLeg: q.newLeg ? apiLegQuote(q.newLeg) : undefined });

  // ------------------------------------------------------------ request handling
  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const query = Object.fromEntries(url.searchParams);
    const queryAll = (k) => url.searchParams.getAll(k);
    const method = req.method;
    if (settleRewards(store.state)) store.save();
    const cookies = parseCookies(req.headers.cookie);
    let sid = cookies.sid;
    let sess = sid && sessions.get(sid);
    const setCookie = [];
    if (!sess) {
      sid = randomBytes(12).toString('hex');
      sess = { userId: null, cart: null, flash: null };
      sessions.set(sid, sess);
      setCookie.push(`sid=${sid}; Path=/; HttpOnly; SameSite=Lax`);
    }
    const hdr = setCookie.length ? { 'set-cookie': setCookie } : {};
    const state = () => store.state;
    const sessionUser = () => (sess.userId ? state().users[sess.userId] : null);
    const ctx = () => {
      const c = { state: state(), user: sessionUser(), path: url.pathname + url.search, query, flash: sess.flash };
      sess.flash = null;
      return c;
    };
    const page = (html, status = 200) => send(res, status, html, 'text/html; charset=utf-8', hdr);
    const go = (to, flash) => {
      if (flash) sess.flash = flash;
      redirect(res, to, hdr);
    };
    const needUser = () => {
      const u = sessionUser();
      if (!u) {
        go(`/login?next=${encodeURIComponent(url.pathname + url.search)}`, { type: 'info', text: 'Please sign in to continue.' });
        return null;
      }
      return u;
    };

    // static
    if (path === '/static/styles.css') return send(res, 200, CSS, 'text/css');
    if (path === '/favicon.ico') return send(res, 204, '');

    // ---------------- platform endpoints
    if (path.startsWith('/__env')) {
      if (adminToken && req.headers['x-env-token'] !== adminToken && path !== '/__env/health') return json(res, 401, { error: 'invalid env token' });
      const body = method === 'POST' ? await readBody(req) : {};
      const sub = path.slice('/__env'.length) || '/';
      if (sub === '/health') return json(res, 200, { ok: true, catalog: CATALOG_VERSION, fixture: state().fixture, seed: state().seed, clock: state().clock });
      if (sub === '/fixtures') return json(res, 200, { fixtures: listFixtures() });
      if (sub === '/reset' && method === 'POST') {
        store.reset({ fixture: body.fixture, seed: body.seed });
        return json(res, 200, { ok: true, fixture: state().fixture, seed: state().seed, clock: state().clock, reservations: Object.keys(state().reservations) });
      }
      if (sub === '/state') return json(res, 200, state());
      if (sub === '/restore' && method === 'POST') {
        store.restore(body);
        return json(res, 200, { ok: true, clock: state().clock });
      }
      if (sub === '/clock') {
        if (method === 'POST') {
          store.write((s) => {
            if (body.now) {
              if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(body.now)) throw new UserError('now must be YYYY-MM-DDTHH:MM (Eastern time).');
              s.clock = body.now;
            } else if (body.advanceMinutes) s.clock = stampAddMinutes(s.clock, Number(body.advanceMinutes));
          });
        }
        return json(res, 200, { clock: state().clock, timezone: 'America/New_York' });
      }
      if (sub === '/events' && method === 'POST') return json(res, 200, store.write((s) => injectEvent(s, body)));
      if (sub === '/events') return json(res, 200, { runEvents: state().runEvents, log: state().eventLog });
      if (sub === '/emails') {
        const list = state().emails.filter((e) => (!query.user || e.userId === query.user || e.to === query.user) && (!query.since || e.at >= query.since));
        return json(res, 200, { emails: list });
      }
      if (sub === '/inbox') {
        const list = state().emails.filter((e) => !query.user || e.userId === query.user);
        return page(V.inboxPage(ctx(), { emails: list, userId: query.user }));
      }
      return json(res, 404, { error: 'unknown env endpoint' });
    }

    // ---------------- JSON API
    if (path.startsWith('/api/')) {
      const auth = req.headers.authorization || '';
      const tok = auth.startsWith('Bearer ') ? auth.slice(7) : null;
      const apiUser = tok ? Object.values(state().users).find((u) => u.token === tok) : sessionUser();
      const body = method === 'POST' ? await readBody(req) : {};
      const needApiUser = () => {
        if (!apiUser) throw new UserError('Authentication required: send Authorization: Bearer <token>.', 'unauthorized', 401);
        return state().users[apiUser.id];
      };
      const seg = path.split('/').slice(2);
      const r = seg[0];
      if (r === 'stations' && method === 'GET') {
        const q = (query.q || '').toLowerCase();
        return json(res, 200, { stations: STATION_LIST.filter((s) => !q || (s.name + ' ' + s.code).toLowerCase().includes(q)).map((s) => ({ code: s.code, name: s.name, timezone: s.tz })) });
      }
      if (r === 'search' && method === 'GET') {
        const pax = paxFromQuery(query);
        const results = search(state(), { from: parseStation(query.from), to: parseStation(query.to), date: query.date, passengers: paxList(pax) });
        return json(res, 200, { passengers: pax, results });
      }
      if (r === 'fare-rules') return json(res, 200, { fares: FARES, common: COMMON_RULES, passengerTypes: PAX_TYPES, addons: ADDONS });
      if (r === 'trains' && seg[2] === 'status') return json(res, 200, trainStatus(state(), seg[1]));
      if (r === 'trains' && seg[2] === 'seats') {
        const run = parseRunId(seg[1]);
        if (!run) throw new UserError('Unknown train run.', 'unknown_train', 404);
        const map = seatMap(state(), run, query.cls || 'business');
        if (!map) throw new UserError('Seat selection is not available for this train/class.', 'no_seat_selection');
        return json(res, 200, { runId: run.id, cls: query.cls || 'business', seats: map.map(({ id, car, row, letter, window, table, taken }) => ({ id, car, row, letter, window, table, taken })) });
      }
      const user = needApiUser();
      if (r === 'orders' && seg[1] === 'quote' && method === 'POST') return json(res, 200, apiQuote(quoteOrder(state(), user, body)));
      if (r === 'orders' && !seg[1] && method === 'POST') {
        const out = store.write((s) => purchase(s, s.users[user.id], body));
        return json(res, 201, apiRes(state(), out));
      }
      if (r === 'reservations' && !seg[1]) return json(res, 200, { reservations: Object.values(state().reservations).filter((x) => x.userId === user.id).map((x) => apiRes(state(), x)) });
      if (r === 'reservations' && seg[1]) {
        const id = seg[1].toUpperCase();
        const action = seg.slice(2).join('/');
        if (!action && method === 'GET') return json(res, 200, apiRes(state(), getReservation(state(), user, id)));
        if (action === 'cancel/quote') return json(res, 200, cancelQuote(state(), user, id, arr(body.legs), body.option || 'refund'));
        if (action === 'cancel' && method === 'POST') return json(res, 200, store.write((s) => cancelConfirm(s, s.users[user.id], id, arr(body.legs), body.option || 'refund')));
        if (action === 'change/quote') return json(res, 200, apiChangeQuote(changeQuote(state(), user, id, body.leg, body)));
        if (action === 'change' && method === 'POST')
          return json(res, 200, apiChangeQuote(store.write((s) => changeConfirm(s, s.users[user.id], id, body.leg, body, { cardId: body.cardId, newCard: body.newCard }))));
        if (action === 'upgrade' && method === 'POST') return json(res, 200, store.write((s) => upgradeLeg(s, s.users[user.id], id, body.leg, body.couponId)));
        if (action === 'seats' && method === 'POST') return json(res, 200, store.write((s) => assignSeats(s, s.users[user.id], id, body.leg, body.seats)));
      }
      if (r === 'rewards' && seg[1] === 'buy' && seg[2] === 'quote') return json(res, 200, buyQuote(state(), user, Number(query.points ?? body.points)));
      if (r === 'rewards' && seg[1] === 'buy' && method === 'POST') return json(res, 200, store.write((s) => buyPoints(s, s.users[user.id], body)));
      if (r === 'rewards' && seg[1] === 'share' && method === 'POST') return json(res, 200, store.write((s) => sharePoints(s, s.users[user.id], body)));
      if (r === 'account' && !seg[1]) {
        const { password, token, ...pub } = user;
        void password; void token;
        return json(res, 200, { ...pub, vouchers: Object.values(state().vouchers).filter((v) => v.userId === user.id) });
      }
      if (r === 'account' && seg[1] === 'vouchers') return json(res, 200, { vouchers: Object.values(state().vouchers).filter((v) => v.userId === user.id) });
      if (r === 'account' && seg[1] === 'rewards') return json(res, 200, { ...user.rewards, pendingPoints: pendingPoints(state(), user) });
      if (r === 'account' && seg[1] === 'cards' && seg[2]) {
        const c = user.cards.find((x) => x.id === seg[2]);
        if (!c) throw new UserError('Card not found.', 'not_found', 404);
        return json(res, 200, c);
      }
      return json(res, 404, { error: { code: 'not_found', message: `No API route ${method} ${path}` } });
    }

    // ---------------- web pages
    if (path === '/' && method === 'GET') {
      const s = {};
      try {
        if (query.from) s.from = parseStation(query.from);
        if (query.to) s.to = parseStation(query.to);
      } catch {}
      s.depart = query.depart;
      s.ret = query.return;
      return page(V.homePage(ctx(), s));
    }

    if (path === '/login') {
      if (method === 'GET') return page(V.loginPage(ctx(), { next: query.next }));
      const b = await readBody(req);
      const id = String(b.email || '').trim().toLowerCase();
      const u = Object.values(state().users).find((x) => x.email.toLowerCase() === id || x.rewards.number === id);
      if (!u || u.password !== b.password) return page(V.loginPage(ctx(), { next: b.next, error: 'The email or password is incorrect.' }), 401);
      sess.userId = u.id;
      const next = typeof b.next === 'string' && b.next.startsWith('/') && !b.next.startsWith('//') ? b.next : '/';
      return go(next, { type: 'ok', text: `Welcome back, ${u.first}.` });
    }
    if (path === '/logout' && method === 'POST') {
      sess.userId = null;
      sess.cart = null;
      return go('/', { type: 'info', text: 'You are signed out.' });
    }

    if (path === '/search' && method === 'GET') {
      const leg = query.leg === 'ret' ? 'ret' : 'out';
      let cart = sess.cart;
      try {
        if (leg === 'out') {
          const from = parseStation(query.from);
          const to = parseStation(query.to);
          if (!from || !to) throw new UserError('Enter both an origin and a destination.', 'missing_station');
          const depart = query.date || query.depart;
          const ret = query.trip === 'oneway' ? '' : query.return || '';
          if (ret && !isValidDay(ret)) throw new UserError('Enter a valid return date.', 'invalid_date');
          if (ret && ret < depart) throw new UserError('The return date must be on or after the departure date.', 'invalid_date');
          const pax = paxFromQuery(query);
          const sq = Object.fromEntries(Object.entries(query).filter(([k]) => !['open', 'sort', 'route'].includes(k)));
          const same = cart && cart.search.from === from && cart.search.to === to && JSON.stringify(cart.search.pax) === JSON.stringify(pax);
          cart = sess.cart = {
            search: { from, to, depart, ret: ret || null, pax },
            searchQuery: sq,
            out: null,
            ret: null,
            passengers: same && cart.passengers ? cart.passengers : null,
            addons: {},
            seats: {},
            payment: same && cart.payment ? cart.payment : { method: 'card', vouchers: [] },
          };
          const results = search(state(), { from, to, date: depart, passengers: paxList(pax) });
          return page(V.resultsPage(ctx(), { cart, leg, results, from, to, date: depart, open: query.open, sort: query.sort, route: query.route }));
        }
        if (!cart || !cart.out || !cart.search.ret) return go('/', { type: 'err', text: 'Start a new search.' });
        const date = query.date || cart.search.ret;
        const results = search(state(), { from: cart.search.to, to: cart.search.from, date, passengers: paxList(cart.search.pax) });
        return page(V.resultsPage(ctx(), { cart, leg, results, from: cart.search.to, to: cart.search.from, date, open: query.open, sort: query.sort, route: query.route }));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        sess.flash = { type: 'err', text: e.message };
        return page(V.homePage(ctx(), { depart: query.depart, ret: query.return }));
      }
    }

    if (path === '/cart/select' && method === 'POST') {
      const b = await readBody(req);
      const cart = sess.cart;
      if (!cart) return go('/', { type: 'err', text: 'Your search expired. Start a new search.' });
      const key = b.leg === 'ret' ? 'ret' : 'out';
      const run = parseRunId(b.runId);
      const from = key === 'out' ? cart.search.from : cart.search.to;
      const to = key === 'out' ? cart.search.to : cart.search.from;
      const info = run && classFares(state(), run, b.cls, from, to);
      const opt = info && info.options.find((o) => o.fare === b.fare);
      if (!opt || !opt.available) return go(key === 'out' ? `/search?${new URLSearchParams(cart.searchQuery)}` : '/search?leg=ret', { type: 'err', text: 'That fare is no longer available. Choose another.' });
      if (key === 'out' && cart.out && cart.out.runId !== b.runId) cart.ret = null;
      cart[key] = { runId: b.runId, cls: b.cls, fare: b.fare };
      cart.seats[key] = {};
      cart.addons[key] = [];
      if (key === 'out' && cart.search.ret && !cart.ret) return go('/search?leg=ret');
      return go('/cart/travelers');
    }

    if (path.startsWith('/cart/')) {
      const u = needUser();
      if (!u) return;
      const cart = sess.cart;
      if (!cart || !cart.out || (cart.search.ret && !cart.ret)) return go('/', { type: 'err', text: 'Choose your trains first.' });
      if (!cart.passengers) {
        cart.passengers = paxList(cart.search.pax);
        const p0 = cart.passengers[0];
        if (!['child', 'infant'].includes(p0.type)) Object.assign(p0, { first: u.first, last: u.last, dob: u.dob });
      }
      const legsInfo = () => ['out', 'ret'].filter((k) => cart[k]).map((k) => {
        const run = parseRunId(cart[k].runId);
        const from = k === 'out' ? cart.search.from : cart.search.to;
        const to = k === 'out' ? cart.search.to : cart.search.from;
        return { key: k, run, seg: segment(run, from, to), cls: cart[k].cls };
      });
      const validate = () => quoteOrder(state(), u, cartOrder(cart, { method: 'card' }));
      const afterTravelers = () => {
        const sl = seatLegs(cart);
        return sl.length ? `/cart/seats?leg=${sl[0]}` : '/cart/review';
      };

      if (path === '/cart/travelers') {
        if (method === 'GET') return page(V.travelersPage(ctx(), { cart, quoteLegs: legsInfo() }));
        const b = await readBody(req);
        const prev = cart.passengers;
        cart.passengers = prev.map((p, i) => {
          const savedId = b[`saved_${i}`];
          let first = String(b[`first_${i}`] || '').trim();
          let last = String(b[`last_${i}`] || '').trim();
          let dob = b[`dob_${i}`] || null;
          if (savedId) {
            const t = savedId === 'self' ? { first: u.first, last: u.last, dob: u.dob, type: null } : u.travelers.find((x) => x.id === savedId);
            if (t) {
              if (t.type && t.type !== p.type) {
                sess.flash = { type: 'err', text: `${t.first} ${t.last} is saved as ${PAX_TYPES[t.type].label}, but passenger ${i + 1} is ${PAX_TYPES[p.type].label}. Change the passenger counts in your search.` };
              }
              ({ first, last } = t);
              dob = t.dob || dob;
            }
          }
          return { type: p.type, first, last, dob };
        });
        cart.addons = {};
        for (const { key } of legsInfo()) {
          cart.addons[key] = [];
          cart.passengers.forEach((_, i) => {
            if (b[`pet_${key}_${i}`]) cart.addons[key].push({ type: 'pet', paxIndex: i });
            if (b[`bike_${key}_${i}`]) cart.addons[key].push({ type: 'bike', paxIndex: i });
          });
        }
        if (sess.flash) return page(V.travelersPage(ctx(), { cart, quoteLegs: legsInfo() }));
        try {
          validate();
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          return page(V.travelersPage(ctx(), { cart, quoteLegs: legsInfo(), error: e.message }), 400);
        }
        return go(afterTravelers());
      }

      if (path === '/cart/seats') {
        const b = method === 'POST' ? await readBody(req) : {};
        const key = (method === 'GET' ? query.leg : b.leg) === 'ret' ? 'ret' : 'out';
        const info = legsInfo().find((x) => x.key === key);
        if (!info || !info.run.features.seatSelection.includes(info.cls)) return go('/cart/review');
        const nextHref = () => {
          const sl = seatLegs(cart);
          const i = sl.indexOf(key);
          return i >= 0 && sl[i + 1] ? `/cart/seats?leg=${sl[i + 1]}` : '/cart/review';
        };
        const render = (error) => page(V.seatsPage(ctx(), { cart, key, run: info.run, seg: info.seg, cls: info.cls, map: seatMap(state(), info.run, info.cls), error, action: '/cart/seats', backHref: '/cart/travelers', title: `Choose seats: ${key === 'out' ? 'departing' : 'return'} train` }), error ? 400 : 200);
        if (method === 'GET') return render();
        const prevSeats = cart.seats[key];
        cart.seats[key] = {};
        cart.passengers.forEach((_, i) => {
          if (b[`seat_${i}`]) cart.seats[key][i] = b[`seat_${i}`];
        });
        try {
          validate();
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          cart.seats[key] = prevSeats;
          return render(e.message);
        }
        return go(nextHref());
      }

      if (path === '/cart/payment' && method === 'POST') {
        const b = await readBody(req);
        cart.payment.method = b.method === 'points' ? 'points' : 'card';
        return go('/cart/review');
      }
      if (path === '/cart/voucher' && method === 'POST') {
        const b = await readBody(req);
        const code = String(b.code || '').trim().toUpperCase();
        const v = state().vouchers[code];
        const today = state().clock.slice(0, 10);
        if (!v || v.userId !== u.id) return go('/cart/review', { type: 'err', text: `eVoucher ${code || '(blank)'} was not found on your account.` });
        if (v.expires < today) return go('/cart/review', { type: 'err', text: `eVoucher ${code} expired on ${v.expires}.` });
        if (v.balanceCents <= 0) return go('/cart/review', { type: 'err', text: `eVoucher ${code} has no remaining balance.` });
        if (!cart.payment.vouchers.includes(code)) cart.payment.vouchers.push(code);
        return go('/cart/review', { type: 'ok', text: `eVoucher ${code} applied.` });
      }
      if (path === '/cart/coupon' && method === 'POST') {
        const b = await readBody(req);
        cart.payment.companionCouponId = b.couponId || null;
        try {
          quoteOrder(state(), u, cartOrder(cart));
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          cart.payment.companionCouponId = null;
          return go('/cart/review', { type: 'err', text: e.message });
        }
        return go('/cart/review', { type: 'ok', text: b.couponId ? `Companion coupon ${b.couponId} applied.` : 'Companion coupon removed.' });
      }
      if (path === '/cart/voucher/remove' && method === 'POST') {
        const b = await readBody(req);
        cart.payment.vouchers = cart.payment.vouchers.filter((c) => c !== b.code);
        return go('/cart/review');
      }
      if (path === '/cart/review' && method === 'GET') {
        let quote;
        try {
          quote = quoteOrder(state(), u, cartOrder(cart));
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          if (e.code === 'no_coupon' || (e.code === 'not_eligible' && cart.payment.companionCouponId)) {
            cart.payment.companionCouponId = null;
            sess.flash = { type: 'err', text: e.message };
            return go('/cart/review');
          }
          if (e.code === 'insufficient_points') {
            cart.payment.method = 'card';
            sess.flash = { type: 'err', text: e.message };
            return go('/cart/review');
          }
          return go(e.code === 'invalid_passenger' ? '/cart/travelers' : `/search?${new URLSearchParams(cart.searchQuery)}`, { type: 'err', text: e.message });
        }
        return page(V.reviewPage(ctx(), { cart, quote }));
      }
      if (path === '/cart/purchase' && method === 'POST') {
        const b = await readBody(req);
        const payment = { method: cart.payment.method, vouchers: cart.payment.vouchers, companionCouponId: cart.payment.companionCouponId || undefined };
        if (b.cardId && b.cardId !== 'new') payment.cardId = b.cardId;
        else payment.newCard = { number: b.cardNumber, exp: b.cardExp, cvv: b.cardCvv, name: b.cardName, zip: b.cardZip, save: !!b.cardSave };
        const order = { ...cartOrder(cart, payment), expectedCardCharge: b.expectedCardCharge, expectedPoints: b.expectedPoints };
        try {
          if (!b.agree) throw new UserError('Please accept the fare rules and terms to continue.', 'terms_required');
          const r = store.write((s) => purchase(s, s.users[u.id], order));
          sess.cart = null;
          return go(`/trips/${r.id}?new=1`);
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          let quote;
          try {
            quote = quoteOrder(state(), u, cartOrder(cart));
          } catch (e2) {
            return go(`/search?${new URLSearchParams(cart.searchQuery)}`, { type: 'err', text: e2.message });
          }
          return page(V.reviewPage(ctx(), { cart, quote, error: e.message }), e.status || 400);
        }
      }
      return page(V.notFoundPage(ctx()), 404);
    }

    if (path === '/trips' || path.startsWith('/trips/') || path === '/rewards' || path.startsWith('/rewards/') || path.startsWith('/account')) {
      const u = needUser();
      if (!u) return;
      if (path === '/trips') return page(V.tripsPage(ctx(), { tab: query.tab }));
      if (path === '/trips/find') {
        const id = String(query.id || '').trim().toUpperCase();
        const r = state().reservations[id];
        if (r && r.userId === u.id) return go(`/trips/${id}`);
        return go('/trips', { type: 'err', text: `Reservation ${id || '(blank)'} was not found on your account.` });
      }
      if (path === '/rewards' && method === 'GET') return page(V.rewardsPage(ctx(), { pending: pendingPoints(state(), u) }));
      if (path === '/rewards/buy' && method === 'POST') {
        const b = await readBody(req);
        try {
          const out = store.write((s) => buyPoints(s, s.users[u.id], { points: Number(b.points), cardId: b.cardId }));
          return go('/rewards', { type: 'ok', text: `Purchased ${out.points.toLocaleString()} points for $${(out.priceCents / 100).toFixed(2)} (${out.ref}).` });
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          return go('/rewards', { type: 'err', text: e.message });
        }
      }
      if (path === '/rewards/share' && method === 'POST') {
        const b = await readBody(req);
        try {
          const out = store.write((s) => sharePoints(s, s.users[u.id], { toNumber: b.toNumber, toLastName: b.toLastName, points: Number(b.points) }));
          return go('/rewards', { type: 'ok', text: `Shared ${out.shared.toLocaleString()} points with ${out.to.first} ${out.to.last}.` });
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          return go('/rewards', { type: 'err', text: e.message });
        }
      }
      if (path === '/account') return page(V.accountPage(ctx(), {}));
      let m;
      if ((m = /^\/account\/cards\/([\w-]+)(\/delete)?$/.exec(path))) {
        const card = u.cards.find((c) => c.id === m[1]);
        if (!card) return page(V.notFoundPage(ctx(), 'Card not found.'), 404);
        if (m[2] && method === 'POST') {
          store.write((s) => {
            const uu = s.users[u.id];
            uu.cards = uu.cards.filter((c) => c.id !== m[1]);
          });
          return go('/account', { type: 'ok', text: `${card.brand} ending ${card.last4} removed.` });
        }
        return page(V.cardPage(ctx(), { card }));
      }
      if (path === '/account/travelers' && method === 'POST') {
        const b = await readBody(req);
        if (!String(b.first || '').trim() || !String(b.last || '').trim() || !PAX_TYPES[b.type]) return go('/account', { type: 'err', text: 'Enter first name, last name and passenger type.' });
        store.write((s) => {
          const uu = s.users[u.id];
          uu.travelers.push({ id: 't_' + randomBytes(3).toString('hex'), first: String(b.first).trim(), last: String(b.last).trim(), type: b.type, dob: b.dob || null });
        });
        return go('/account', { type: 'ok', text: 'Traveler saved.' });
      }
      if ((m = /^\/account\/travelers\/([\w-]+)\/delete$/.exec(path)) && method === 'POST') {
        store.write((s) => {
          const uu = s.users[u.id];
          uu.travelers = uu.travelers.filter((t) => t.id !== m[1]);
        });
        return go('/account', { type: 'ok', text: 'Traveler removed.' });
      }

      if ((m = /^\/trips\/([A-Za-z0-9]{6})(\/.*)?$/.exec(path))) {
        let r;
        try {
          r = getReservation(state(), u, m[1]);
        } catch (e) {
          return page(V.notFoundPage(ctx(), e.message), 404);
        }
        const sub = m[2] || '';
        if (!sub) return page(V.tripPage(ctx(), { res: r, isNew: query.new === '1' }));
        if (sub === '/eticket') return page(V.eticketPage(ctx(), { res: r }));
        if (sub === '/upgrade' && method === 'POST') {
          const b = await readBody(req);
          try {
            store.write((s) => upgradeLeg(s, s.users[u.id], r.id, b.leg, b.couponId));
            return go(`/trips/${r.id}`, { type: 'ok', text: `Segment ${b.leg} upgraded to Business.` });
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            return go(`/trips/${r.id}`, { type: 'err', text: e.message });
          }
        }
        if (sub === '/cancel') {
          if (method === 'GET') {
            const legIds = queryAll('legs').length ? queryAll('legs') : r.legs.filter((l) => ['upcoming', 'train_cancelled'].includes(legState(state(), l))).map((l) => l.id);
            const option = query.option === 'evoucher' ? 'evoucher' : 'refund';
            let quote = null;
            let error = null;
            try {
              if (legIds.length) quote = cancelQuote(state(), u, r.id, legIds, option);
            } catch (e) {
              if (!(e instanceof UserError)) throw e;
              error = e.message;
            }
            return page(V.cancelPage(ctx(), { res: r, quote, legIds, option, error }));
          }
          const b = await readBody(req);
          try {
            const out = store.write((s) => cancelConfirm(s, s.users[u.id], r.id, arr(b.legs), b.option === 'evoucher' ? 'evoucher' : 'refund'));
            return go(`/trips/${r.id}`, { type: 'ok', text: `Cancellation confirmed. Card refund ${(out.refundToCardCents / 100).toFixed(2)} USD, eVoucher ${(out.eVoucherCents / 100).toFixed(2)} USD${out.voucherCode ? ` (${out.voucherCode})` : ''}, points returned ${out.pointsReturned}.` });
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            return go(`/trips/${r.id}/cancel`, { type: 'err', text: e.message });
          }
        }
        if (sub === '/change' && method === 'GET') {
          const leg = r.legs.find((l) => l.id === (query.leg || 'L1'));
          if (!leg) return page(V.notFoundPage(ctx(), 'Segment not found.'), 404);
          const date = query.date || leg.depLocal.slice(0, 10);
          let results = [];
          let error = null;
          try {
            results = search(state(), { from: leg.from, to: leg.to, date, passengers: r.passengers });
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            error = e.message;
          }
          const pseudoCart = { search: { pax: {} }, passengers: r.passengers };
          return page(V.resultsPage(ctx(), { cart: pseudoCart, leg: leg.id, results, from: leg.from, to: leg.to, date, open: query.open, sort: query.sort, route: query.route, error, changeCtx: { resId: r.id, legId: leg.id } }));
        }
        if (sub === '/change/review' && method === 'POST') {
          const b = await readBody(req);
          const sel = { runId: b.runId, cls: b.cls, fare: b.fare };
          try {
            const q = changeQuote(state(), u, r.id, b.leg, sel);
            return page(V.changeReviewPage(ctx(), { res: r, q, sel }));
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            return go(`/trips/${r.id}/change?leg=${encodeURIComponent(b.leg)}`, { type: 'err', text: e.message });
          }
        }
        if (sub === '/change/confirm' && method === 'POST') {
          const b = await readBody(req);
          const sel = { runId: b.runId, cls: b.cls, fare: b.fare, expectedCharge: b.expectedCharge };
          try {
            const out = store.write((s) => changeConfirm(s, s.users[u.id], r.id, b.leg, sel, { cardId: b.cardId }));
            const run = parseRunId(out.leg.runId);
            const seatHint = run.features.seatSelection.includes(out.leg.cls) ? ' Choose new seats with "Select seats".' : '';
            return go(`/trips/${r.id}`, { type: 'ok', text: `Your trip was changed to train ${out.leg.trainNo}.${seatHint}` });
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            return go(`/trips/${r.id}/change?leg=${encodeURIComponent(b.leg)}`, { type: 'err', text: e.message });
          }
        }
        if (sub === '/seats') {
          const b = method === 'POST' ? await readBody(req) : {};
          const legId = method === 'GET' ? query.leg : b.leg;
          const leg = r.legs.find((l) => l.id === legId);
          if (!leg) return page(V.notFoundPage(ctx(), 'Segment not found.'), 404);
          const run = parseRunId(leg.runId);
          const seg = segment(run, leg.from, leg.to);
          const render = (error) => {
            const c = ctx();
            c.chosenSeats = leg.seats || {};
            c.passengers = r.passengers;
            const map = seatMap(state(), run, leg.cls, leg.id);
            if (!map) return page(V.notFoundPage(c, 'Seat selection is not available for this train.'), 400);
            return page(V.seatsPage(c, { key: leg.id, run, seg, cls: leg.cls, map, error, action: `/trips/${r.id}/seats`, backHref: `/trips/${r.id}`, title: `Select seats for ${leg.id}` }), error ? 400 : 200);
          };
          if (method === 'GET') return render();
          const seats = {};
          r.passengers.forEach((_, i) => {
            if (b[`seat_${i}`]) seats[i] = b[`seat_${i}`];
          });
          try {
            store.write((s) => assignSeats(s, s.users[u.id], r.id, leg.id, seats));
            return go(`/trips/${r.id}`, { type: 'ok', text: 'Seats saved.' });
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            return render(e.message);
          }
        }
      }
      return page(V.notFoundPage(ctx()), 404);
    }

    if (path === '/status') {
      let status = null;
      let error = null;
      if (query.train) {
        try {
          status = trainStatus(state(), `${String(query.train).trim()}-${query.date || state().clock.slice(0, 10)}`);
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          error = e.message;
        }
      }
      return page(V.statusPage(ctx(), { train: query.train, date: query.date, status, error }));
    }
    if (path === '/stations') return page(V.stationsPage(ctx(), { q: query.q }));
    if (path === '/help') return page(V.helpPage(ctx()));
    return page(V.notFoundPage(ctx()), 404);
  }

  const server = http.createServer(async (req, res) => {
    try {
      await handle(req, res);
    } catch (e) {
      const isApi = req.url.startsWith('/api/') || req.url.startsWith('/__env');
      if (e instanceof UserError) {
        if (isApi) return json(res, e.status, { error: { code: e.code, message: e.message } });
        res.writeHead(e.status, { 'content-type': 'text/plain' });
        return res.end(e.message);
      }
      console.error(e);
      if (!res.headersSent) res.writeHead(500, { 'content-type': isApi ? 'application/json' : 'text/plain' });
      res.end(isApi ? JSON.stringify({ error: { code: 'server_error', message: String(e.message) } }) : 'Internal error');
    }
  });
  server.store = store;
  return server;
}


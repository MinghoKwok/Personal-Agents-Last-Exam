// Server-rendered HTML pages. Every interactive element is a plain link or form so
// computer-use agents can operate the site without JavaScript.
import { esc, money, moneyShort, fmtTime, toMin, fmtDuration, fmtDay, fmtDayShort, fmtStamp, addDays, pts } from './util.js';
import { STATION, STATION_LIST, tzAbbr, SERVICE_START, SERVICE_END, parseRunId, segment } from './data.js';
import { FARES, COMMON_RULES, CLASS_LABEL, CLASS_NOTE, PAX_TYPES, PAX_ORDER, ADDONS, seatLayout, POINT_VALUE_CENTS, MAX_PASSENGERS, PET_MAX_MINUTES } from './pricing.js';
import { legState, reservationStatus } from './booking.js';
import { TIERS, tierOf, nextTier, availableCoupons, COUPON_NOTE, BUY_CENTS_PER_POINT, BUY_MAX_PER_YEAR, SHARE_MAX_PER_YEAR, SHARE_MIN, EARN_PER_DOLLAR, companionIndex } from './rewards.js';

const LOGO = `<svg width="44" height="28" viewBox="0 0 44 28" aria-hidden="true"><path d="M2 22 C14 4, 30 2, 42 4" stroke="#fff" stroke-width="3.2" fill="none" stroke-linecap="round"/><path d="M6 26 C17 11, 31 9, 42 10" stroke="#7cc3ea" stroke-width="3.2" fill="none" stroke-linecap="round"/><path d="M11 27 C20 17, 32 15, 42 16" stroke="#fff" stroke-width="3.2" fill="none" stroke-linecap="round" opacity=".8"/></svg>`;

const t12 = (stamp) => fmtTime(toMin(stamp.slice(11, 16)));
const dayPlus = (a, b) => {
  const d = Math.round((new Date(b.slice(0, 10)) - new Date(a.slice(0, 10))) / 86400000);
  return d > 0 ? `<sup title="Arrives ${d} day(s) later">+${d}</sup>` : '';
};
export const stationName = (c) => (STATION[c] ? `${STATION[c].name} (${c})` : c);
const short = (c) => (STATION[c] ? `${STATION[c].name.split(' - ')[0]} (${c})` : c);

export function layout(ctx, { title, body, nav = '', wide = false }) {
  const u = ctx.user;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | Amtrak</title><link rel="stylesheet" href="/static/styles.css"></head>
<body>
<div class="util"><div class="wrap"><a href="/status">Train Status</a><a href="/stations">Stations</a><a href="/help">Help &amp; Policies</a><span>Simulated clock: <b data-testid="clock">${esc(fmtStamp(ctx.state.clock))} ET</b></span></div></div>
<header class="top"><div class="wrap">
  <a class="brand" href="/" aria-label="Amtrak home">${LOGO}<span class="word">AMTRAK</span></a>
  <nav class="main">
    <a href="/" class="${nav === 'book' ? 'on' : ''}">Book</a>
    <a href="/trips" class="${nav === 'trips' ? 'on' : ''}">My Trips</a>
    <a href="/status" class="${nav === 'status' ? 'on' : ''}">Train Status</a>
    <a href="/rewards" class="${nav === 'rewards' ? 'on' : ''}">Guest Rewards</a>
  </nav>
  <div class="acct">${u
    ? `<a class="pts-chip" href="/rewards" style="text-decoration:none">${esc(u.rewards.tier)} · ${esc(pts(u.rewards.points))}</a><a href="/account">Hi, ${esc(u.first)}</a><form method="post" action="/logout" style="display:inline"><button class="btn sm alt" type="submit">Sign Out</button></form>`
    : `<a class="btn sm alt" href="/login?next=${encodeURIComponent(ctx.path)}">Sign In</a>`}</div>
</div></header>
<main><div class="wrap${wide ? ' wide' : ''}">${ctx.flash ? `<div class="alert ${esc(ctx.flash.type)}" role="alert">${esc(ctx.flash.text)}</div>` : ''}${body}</div></main>
<footer class="bottom"><div class="wrap">This is a simulated booking site for agent evaluation. Timetables come from Amtrak's public GTFS feed; fares, seats, payments and emails are simulated and nothing is charged. <a href="/help">Policies</a></div></footer>
</body></html>`;
}

// ---------------------------------------------------------------- booking widget
export function stationDatalist() {
  return `<datalist id="stations">${STATION_LIST.map((s) => `<option value="${esc(s.name)} (${s.code})"></option>`).join('')}</datalist>`;
}

export function bookingForm(ctx, s = {}) {
  const pax = s.pax || { adult: 1 };
  const total = PAX_ORDER.reduce((n, k) => n + (pax[k] || 0), 0);
  const round = !!s.ret;
  return `<form class="book" method="get" action="/search" data-testid="booking-form">
  <div class="tabs">
    <label><input type="radio" name="trip" value="oneway" ${round ? '' : 'checked'}><span>One-Way</span></label>
    <label><input type="radio" name="trip" value="round" ${round ? 'checked' : ''}><span>Round-Trip</span></label>
  </div>
  <div class="grid">
    <label class="f">From<input type="text" name="from" list="stations" placeholder="City or station" value="${esc(s.from ? stationName(s.from) : '')}" required></label>
    <label class="f">To<input type="text" name="to" list="stations" placeholder="City or station" value="${esc(s.to ? stationName(s.to) : '')}" required></label>
    <label class="f">Depart<input type="date" name="depart" min="${SERVICE_START}" max="${SERVICE_END}" value="${esc(s.depart || '')}" required></label>
    <label class="f">Return (round-trip)<input type="date" name="return" min="${SERVICE_START}" max="${SERVICE_END}" value="${esc(s.ret || '')}"></label>
    <div class="f" style="position:relative"><label class="f">Passengers</label>
      <details class="pax-panel"><summary data-testid="pax-summary">${total} passenger${total === 1 ? '' : 's'}</summary>
      <div class="pax-box">${PAX_ORDER.map((k) => `<label class="pax-row"><span>${PAX_TYPES[k].label}<small>${PAX_TYPES[k].ages}</small></span><input type="number" name="${k}" min="0" max="${MAX_PASSENGERS}" value="${pax[k] || 0}"></label>`).join('')}
      <p class="small muted">Up to ${MAX_PASSENGERS} passengers. Discounts are applied at checkout and require valid ID on board.</p></div></details>
    </div>
    <button class="btn" type="submit" data-testid="find-trains">FIND TRAINS</button>
  </div>
  ${stationDatalist()}
</form>`;
}

export function homePage(ctx, s) {
  const body = `<section class="hero"><div class="wrap"><h1>Where would you like to go?</h1><p>Book trains across ${Object.keys(STATION).length} stations. Travel dates ${fmtDayShort(SERVICE_START)} – ${fmtDayShort(SERVICE_END)}.</p>${bookingForm(ctx, s)}</div></section>
  <div class="grid g3">
    <div class="card"><h3>Saver, Value, Flex</h3><p class="small">Choose the fare that fits your plans: Saver is lowest but non-refundable; Value can be changed for free; Flex is fully refundable. <a href="/help">Fare rules</a></p></div>
    <div class="card"><h3>Guest Rewards</h3><p class="small">Earn ${2} points per dollar and redeem points for travel. ${ctx.user ? `You have <b>${pts(ctx.user.rewards.points)}</b>.` : '<a href="/login">Sign in</a> to see your balance.'}</p></div>
    <div class="card"><h3>Manage your trip</h3><p class="small">Change trains, pick Acela seats, or cancel in <a href="/trips">My Trips</a>. Check delays in <a href="/status">Train Status</a>.</p></div>
  </div>`;
  return layout(ctx, { title: 'Book Train Tickets', body, nav: 'book' });
}

// ---------------------------------------------------------------- results
function steps(cart, cur) {
  const list = ['Trains', cart.search.ret ? 'Return' : null, 'Travelers', 'Seats', 'Review & Pay'].filter(Boolean);
  const i = list.indexOf(cur);
  return `<div class="steps">${list.map((x, k) => `<span class="${k === i ? 'on' : k < i ? 'done' : ''}">${k + 1}. ${x}</span>`).join('')}</div>`;
}

export function resultsPage(ctx, { cart, leg, results, from, to, date, open, sort, route, error, changeCtx }) {
  const paxCount = cart ? cart.passengers?.length || PAX_ORDER.reduce((n, k) => n + (cart.search.pax[k] || 0), 0) : 1;
  const qs = (over) => {
    const p = new URLSearchParams(ctx.query);
    for (const [k, v] of Object.entries(over)) v === null ? p.delete(k) : p.set(k, v);
    return `?${p.toString()}`;
  };
  let list = results;
  if (route) list = list.filter((r) => r.route === route);
  const lowest = (r) => Math.min(...r.classes.map((c) => c.lowestAdultCents ?? Infinity));
  if (sort === 'price') list = [...list].sort((a, b) => lowest(a) - lowest(b));
  if (sort === 'duration') list = [...list].sort((a, b) => a.duration - b.duration);
  const routes = [...new Set(results.map((r) => r.route))];
  const dates = [-3, -2, -1, 0, 1, 2, 3].map((d) => addDays(date, d)).filter((d) => d >= SERVICE_START && d <= SERVICE_END);
  const heading = changeCtx ? `Change trip ${esc(changeCtx.resId)} · ${changeCtx.legId}` : leg === 'ret' ? 'Select your return train' : 'Select your departing train';
  const body = `
  ${cart && !changeCtx ? steps(cart, leg === 'ret' ? 'Return' : 'Trains') : ''}
  <div class="route-head"><div><div class="od">${esc(short(from))} → ${esc(short(to))}</div><div class="muted small">${heading} · ${esc(fmtDay(date))} · ${paxCount} passenger${paxCount === 1 ? '' : 's'}</div></div>
  ${changeCtx ? `<a class="btn alt sm" href="/trips/${esc(changeCtx.resId)}">Back to trip</a>` : `<a class="btn alt sm" href="/?${new URLSearchParams({ from, to, depart: cart.search.depart, ...(cart.search.ret ? { return: cart.search.ret } : {}) })}">Modify search</a>`}</div>
  ${error ? `<div class="alert err" role="alert">${esc(error)}</div>` : ''}
  <div class="datebar">${dates.map((d) => `<a href="${qs({ date: d, open: null })}" class="${d === date ? 'on' : ''}"><b>${esc(fmtDayShort(d))}</b></a>`).join('')}</div>
  <form class="filters" method="get">${[...new URLSearchParams(ctx.query)].filter(([k]) => !['sort', 'route', 'open'].includes(k)).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('')}
    <label>Sort by <select name="sort"><option value="departure">Departure time</option><option value="price" ${sort === 'price' ? 'selected' : ''}>Lowest price</option><option value="duration" ${sort === 'duration' ? 'selected' : ''}>Shortest trip</option></select></label>
    <label>Route <select name="route"><option value="">All routes</option>${routes.map((r) => `<option ${r === route ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></label>
    <button class="btn sm alt" type="submit">Apply</button><span class="muted small">${list.length} train${list.length === 1 ? '' : 's'} · times are local to each station</span>
  </form>
  ${list.length ? '' : `<div class="card">No trains match this search. Try another date${route ? ' or route' : ''}.</div>`}
  ${list.map((r) => trainCard(ctx, r, { open, qs, leg, changeCtx })).join('')}`;
  return layout(ctx, { title: `${short(from)} to ${short(to)}`, body, nav: changeCtx ? 'trips' : 'book' });
}

function trainCard(ctx, r, { open, qs, leg, changeCtx }) {
  const run = parseRunId(r.runId);
  const seg = segment(run, r.from, r.to);
  const stopsHtml = seg.stopCodes.map((c) => {
    const s = run.stops.find((x) => x.code === c);
    const m = c === r.from ? s.dep : s.arr;
    return `<li>${esc(STATION[c].name)} (${c}) · ${fmtTime(m + STATION[c].offset)} ${tzAbbr(c)}</li>`;
  }).join('');
  const isOpen = open && open.startsWith(r.runId + ':') ? open.split(':')[1] : null;
  const unavailable = r.departed || r.cancelled;
  const cells = r.classes.map((c) => {
    const avail = !unavailable && c.lowestAdultCents != null;
    const label = avail ? `<div class="from">${moneyShort(c.lowestAdultCents)}</div><div class="left">${c.seatsLeft <= 9 ? `${c.seatsLeft} left` : '&nbsp;'}</div>` : `<div class="muted">${r.cancelled ? 'Cancelled' : r.departed ? 'Departed' : 'Sold out'}</div>`;
    return `<div class="cls ${avail ? '' : 'na'} ${isOpen === c.cls ? 'on' : ''}">${avail
      ? `<a href="${qs({ open: `${r.runId}:${c.cls}` })}#t${r.runId}" style="text-decoration:none;display:block" class="cls-link" data-testid="class-${r.trainNo}-${c.cls}"><div class="sum"><div class="cname">${c.label}</div>${label}</div></a>`
      : `<div class="sum"><div class="cname">${c.label}</div>${label}</div>`}</div>`;
  }).join('');
  let panel = '';
  if (isOpen) {
    const c = r.classes.find((x) => x.cls === isOpen);
    if (c) {
      panel = `<div class="fares" data-testid="fares-${r.trainNo}-${c.cls}">${c.options.map((o) => fareCard(ctx, r, c, o, leg, changeCtx)).join('')}
      <div class="small muted" style="grid-column:1/-1">${esc(CLASS_NOTE[c.cls])} Prices are totals for all passengers; discounts applied. ${c.seatSelection ? 'Seats can be chosen after selecting a fare.' : ''}</div></div>`;
    }
  }
  return `<div class="trainwrap" id="t${r.runId}"><article class="train" data-testid="train-${r.trainNo}">
  <div class="info">
    <div class="times">${t12(r.depLocal)}<span class="arrow">→</span>${t12(r.arrLocal)}${dayPlus(r.depLocal, r.arrLocal)}</div>
    <div class="meta"><b>${esc(r.route)} ${esc(r.trainNo)}</b> · ${fmtDuration(r.duration)} · ${r.stops === 0 ? 'Nonstop' : `${r.stops} stop${r.stops === 1 ? '' : 's'}`} · ${tzAbbr(r.from)} → ${tzAbbr(r.to)}
    ${r.cancelled ? ' · <span class="tag bad">Cancelled</span>' : r.delayMin ? ` · <span class="tag warn">Running ${r.delayMin} min late</span>` : ''}
    ${r.petsAllowed ? ' · <span title="Pets allowed in Coach">Pets OK</span>' : ''}${r.bikesAllowed ? ' · Bikes' : ''}
    <details><summary>Stops</summary><ol class="stoplist">${stopsHtml}</ol></details></div>
  </div>
  <div class="classes">${cells}</div>
  ${panel}
  </article></div>`;
}

function fareCard(ctx, r, c, o, leg, changeCtx) {
  const action = changeCtx ? `/trips/${esc(changeCtx.resId)}/change/review` : '/cart/select';
  return `<div class="fare ${o.available ? '' : 'sold'}" data-testid="fare-${r.trainNo}-${c.cls}-${o.fare}">
    <div><b>${esc(o.label)}</b></div>
    <div class="price">${money(o.totalCents)}</div>
    <div class="small muted">or ${pts(o.points)} with Guest Rewards</div>
    <div class="small">${esc(FARES[o.fare].summary)}</div>
    <details class="small"><summary>Fare rules</summary><ul>${FARES[o.fare].rules.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>
    ${o.available
      ? `<form method="post" action="${action}"><input type="hidden" name="leg" value="${esc(changeCtx ? changeCtx.legId : leg)}"><input type="hidden" name="runId" value="${esc(r.runId)}"><input type="hidden" name="cls" value="${esc(c.cls)}"><input type="hidden" name="fare" value="${esc(o.fare)}"><button class="btn" type="submit" style="width:100%">Select</button></form>`
      : `<button class="btn" disabled style="width:100%">Sold out</button>`}
  </div>`;
}

// ---------------------------------------------------------------- travelers
export function travelersPage(ctx, { cart, quoteLegs, error }) {
  const u = ctx.user;
  const pax = cart.passengers;
  const travelers = u.travelers || [];
  const forms = pax.map((p, i) => `<div class="card" data-testid="passenger-${i}">
    <div class="flex between"><h3>Passenger ${i + 1}: ${esc(PAX_TYPES[p.type].label)}</h3><span class="muted small">${esc(PAX_TYPES[p.type].ages)}</span></div>
    ${travelers.length || i === 0 ? `<label class="f" style="max-width:420px">Fill from saved traveler<select name="saved_${i}"><option value="">— Choose —</option>${i === 0 ? `<option value="self">${esc(u.first)} ${esc(u.last)} (me)</option>` : ''}${travelers.map((t) => `<option value="${esc(t.id)}">${esc(t.first)} ${esc(t.last)} (${esc(PAX_TYPES[t.type].label)})</option>`).join('')}</select></label>` : ''}
    <div class="grid g3" style="margin-top:10px">
      <label class="f">First name<input type="text" name="first_${i}" value="${esc(p.first || '')}"></label>
      <label class="f">Last name<input type="text" name="last_${i}" value="${esc(p.last || '')}"></label>
      <label class="f">Date of birth${p.type === 'child' || p.type === 'infant' ? '' : ' (optional)'}<input type="date" name="dob_${i}" value="${esc(p.dob || '')}"></label>
    </div></div>`).join('');
  const addonBlocks = quoteLegs.map(({ key, run, seg, cls }) => {
    const petOk = run.features.pets && cls === 'coach' && seg.duration <= PET_MAX_MINUTES;
    const bikeOk = run.features.bikes;
    const chosen = cart.addons?.[key] || [];
    const has = (type, i) => chosen.some((a) => a.type === type && a.paxIndex === i);
    return `<div class="card"><h3>${key === 'out' ? 'Departing' : 'Return'}: ${esc(run.route)} ${esc(run.no)} · ${esc(short(seg.from))} → ${esc(short(seg.to))}</h3>
      ${petOk || bikeOk ? `<table class="t"><tr><th>Passenger</th>${petOk ? `<th>${ADDONS.pet.label} (${money(ADDONS.pet.price)})</th>` : ''}${bikeOk ? `<th>${ADDONS.bike.label} (${money(ADDONS.bike.price)})</th>` : ''}</tr>
      ${pax.map((p, i) => `<tr><td>Passenger ${i + 1} (${esc(PAX_TYPES[p.type].label)})</td>${petOk ? `<td>${p.type === 'child' || p.type === 'infant' ? '<span class="muted small">Adults only</span>' : `<label><input type="checkbox" name="pet_${key}_${i}" ${has('pet', i) ? 'checked' : ''}> Add pet</label>`}</td>` : ''}${bikeOk ? `<td>${p.type === 'infant' ? '' : `<label><input type="checkbox" name="bike_${key}_${i}" ${has('bike', i) ? 'checked' : ''}> Add bicycle</label>`}</td>` : ''}</tr>`).join('')}</table>
      <p class="small muted">${petOk ? esc(ADDONS.pet.note) + ' ' : ''}${bikeOk ? esc(ADDONS.bike.note) : ''}</p>`
      : `<p class="muted small">${run.kind === 'acela' ? 'Pets and bicycles are not permitted on Acela.' : cls !== 'coach' ? 'Pets may travel in Coach only.' : 'No add-ons are available for this trip.'}</p>`}</div>`;
  }).join('');
  const body = `${steps(cart, 'Travelers')}
  <h1>Who's traveling?</h1>
  ${error ? `<div class="alert err" role="alert">${esc(error)}</div>` : ''}
  <form method="post" action="/cart/travelers" data-testid="travelers-form">
  ${forms}
  <h2>Add-ons</h2>${addonBlocks}
  <div class="flex"><a class="btn alt" href="/search?${esc(new URLSearchParams(cart.searchQuery).toString())}">Back</a><button class="btn" type="submit">Continue</button></div>
  </form>`;
  return layout(ctx, { title: 'Travelers', body, nav: 'book' });
}

// ---------------------------------------------------------------- seats
export function seatMapHtml(map, cls, mine = {}) {
  const L = seatLayout(cls);
  const mineSet = new Set(Object.values(mine));
  return L.cars.map((car) => {
    const seats = map.filter((s) => s.car === car);
    const half = Math.ceil(L.letters.length / 2) === 2 ? 2 : 1;
    const cols = L.letters.length + 1;
    let cells = '';
    for (let r = 1; r <= L.rows; r++) {
      L.letters.forEach((l, k) => {
        if (k === half) cells += '<div class="aisle"></div>';
        const s = seats.find((x) => x.row === r && x.letter === l);
        const cl = ['seat', s.taken && !mineSet.has(s.id) ? 'taken' : '', mineSet.has(s.id) ? 'mine' : '', s.window ? 'win' : ''].join(' ');
        cells += `<div class="${cl}" title="${s.id}${s.window ? ' window' : ' aisle'}${s.table ? ' table' : ''}${s.taken ? ' (taken)' : ''}">${r}${l}</div>`;
      });
    }
    return `<div class="car"><h4>Car ${car} · ${CLASS_LABEL[cls]}</h4><div class="seatgrid" style="grid-template-columns: repeat(${cols}, 34px); grid-auto-flow: row;">${cells}</div></div>`;
  }).join('');
}

function seatSelects(map, passengers, chosen) {
  const free = map.filter((s) => !s.taken || Object.values(chosen).includes(s.id));
  return passengers.map((p, i) => PAX_TYPES[p.type].seat
    ? `<label class="f">Passenger ${i + 1}: ${esc(p.first)} ${esc(p.last)}<select name="seat_${i}" data-testid="seat-select-${i}"><option value="">No preference (assigned at boarding)</option>${free.map((s) => `<option value="${s.id}" ${chosen[i] === s.id ? 'selected' : ''}>Car ${s.car} seat ${s.row}${s.letter} · ${s.window ? 'Window' : 'Aisle'}${s.table ? ' · Table' : ''}</option>`).join('')}</select></label>`
    : `<p class="small muted">Passenger ${i + 1} (infant) sits on a lap.</p>`).join('');
}

export function seatsPage(ctx, { cart, key, run, seg, cls, map, error, action, backHref, title }) {
  const chosen = (cart ? cart.seats?.[key] : ctx.chosenSeats) || {};
  const passengers = cart ? cart.passengers : ctx.passengers;
  const body = `${cart ? steps(cart, 'Seats') : ''}
  <h1>${esc(title || 'Choose your seats')}</h1>
  <p class="muted">${esc(run.route)} ${esc(run.no)} · ${esc(short(seg.from))} → ${esc(short(seg.to))} · ${esc(fmtStamp(seg.depLocal))} · ${CLASS_LABEL[cls]}. Darker outline = window seat. Grey = taken.</p>
  ${error ? `<div class="alert err" role="alert">${esc(error)}</div>` : ''}
  <div class="cols"><div>${seatMapHtml(map, cls, chosen)}</div>
  <div><form class="card" method="post" action="${esc(action)}" data-testid="seat-form"><input type="hidden" name="leg" value="${esc(key)}">${seatSelects(map, passengers, chosen)}
  <div class="flex" style="margin-top:12px"><a class="btn alt" href="${esc(backHref)}">Back</a><button class="btn" type="submit">Save seats</button></div></form></div></div>`;
  return layout(ctx, { title: 'Seats', body, nav: cart ? 'book' : 'trips' });
}

// ---------------------------------------------------------------- review & pay
export function reviewPage(ctx, { cart, quote, error }) {
  const u = ctx.user;
  const pay = cart.payment || { method: 'card', vouchers: [] };
  const myVouchers = Object.values(ctx.state.vouchers).filter((v) => v.userId === u.id && v.balanceCents > 0 && v.expires >= ctx.state.clock.slice(0, 10));
  const legsHtml = quote.legs.map((l, k) => `<div class="leg"><div class="flex between"><div><div class="muted small">${k === 0 ? 'DEPART' : 'RETURN'} · ${esc(fmtDay(l.seg.depLocal.slice(0, 10)))}</div>
    <div class="big">${t12(l.seg.depLocal)} ${esc(short(l.from))} → ${t12(l.seg.arrLocal)}${dayPlus(l.seg.depLocal, l.seg.arrLocal)} ${esc(short(l.to))}</div>
    <div class="small">${esc(l.route)} ${esc(l.trainNo)} · ${fmtDuration(l.seg.duration)} · <b>${esc(l.product)}</b>${Object.keys(l.seats).length ? ` · Seats ${Object.values(l.seats).join(', ')}` : ''}</div>
    ${l.addons.length ? `<div class="small">Add-ons: ${l.addons.map((a) => `${ADDONS[a.type].label} (passenger ${a.paxIndex + 1})`).join(', ')}</div>` : ''}</div>
    <div class="right"><div>${money(l.fareCents)}</div><div class="small muted">${pts(l.pointsCost)}</div></div></div>
    <details class="small"><summary>${esc(FARES[l.fare].label)} fare rules</summary><ul>${FARES[l.fare].rules.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details></div>`).join('');
  const usingPoints = pay.method === 'points';
  const canPoints = u.rewards.points >= quote.pointsCost;
  const body = `${steps(cart, 'Review & Pay')}
  <h1>Review and pay</h1>
  ${error ? `<div class="alert err" role="alert" data-testid="error">${esc(error)}</div>` : ''}
  <div class="cols"><div>
  <div class="card"><h2>Trip</h2>${legsHtml}</div>
  <div class="card"><h2>Travelers</h2><table class="t">${quote.passengers.map((p, i) => `<tr><td>${i + 1}. ${esc(p.first)} ${esc(p.last)}</td><td>${esc(PAX_TYPES[p.type].label)}</td><td class="right">${quote.legs.map((l) => money(l.pax[i].fareCents)).join(' + ')}</td></tr>`).join('')}</table><p class="small"><a href="/cart/travelers">Edit travelers or add-ons</a></p></div>
  <div class="card"><h2>Payment</h2>
    <form method="post" action="/cart/payment" data-testid="payment-method-form">
      <label style="display:block;margin-bottom:8px"><input type="radio" name="method" value="card" ${usingPoints ? '' : 'checked'}> Pay with card${myVouchers.length ? ' and/or eVoucher' : ''} — fare ${money(quote.fareCents)}</label>
      <label style="display:block;margin-bottom:8px"><input type="radio" name="method" value="points" ${usingPoints ? 'checked' : ''} ${canPoints ? '' : 'disabled'}> Pay with Guest Rewards points — ${pts(quote.pointsCost)} <span class="muted small">(you have ${pts(u.rewards.points)}${canPoints ? '' : ', not enough'}). Points value is based on the Value fare: ${(quote.fareCents / Math.max(1, quote.pointsCost)).toFixed(2)}¢ per point for this trip vs. ${POINT_VALUE_CENTS}¢ standard.</span></label>
      <button class="btn sm alt" type="submit">Update payment method</button>
    </form>
    <hr style="border:0;border-top:1px solid var(--line);margin:16px 0">
    ${companionBlock(ctx, cart, quote)}
    <h3>eVouchers</h3>
    ${(pay.vouchers || []).length ? `<ul>${pay.vouchers.map((c) => `<li>${esc(c)} <form style="display:inline" method="post" action="/cart/voucher/remove"><input type="hidden" name="code" value="${esc(c)}"><button class="btn sm alt" type="submit">Remove</button></form></li>`).join('')}</ul>` : '<p class="small muted">No eVoucher applied.</p>'}
    ${myVouchers.length ? `<p class="small">Your eVouchers: ${myVouchers.map((v) => `<b>${esc(v.code)}</b> ${money(v.balanceCents)} (expires ${esc(v.expires)})`).join('; ')}</p>` : ''}
    <form class="flex" method="post" action="/cart/voucher"><input type="text" name="code" placeholder="eVoucher code" data-testid="voucher-input"><button class="btn sm alt" type="submit">Apply eVoucher</button></form>
  </div>
  </div>
  <div><form class="card" method="post" action="/cart/purchase" data-testid="purchase-form">
    <h2>Summary</h2>
    <table class="sum-table" style="width:100%">
      <tr><td>Fare${usingPoints ? ' (points)' : ''}</td><td>${usingPoints ? pts(quote.pointsCharge) : money(quote.fareCents)}</td></tr>
      ${quote.companion ? `<tr><td>Companion coupon (passenger ${quote.companion.paxIndex + 1})</td><td>Free</td></tr>` : ''}
      <tr><td>Add-ons</td><td>${money(quote.addonCents)}</td></tr>
      ${quote.voucherApplied.map((v) => `<tr><td>eVoucher ${esc(v.code)}</td><td>−${money(v.cents)}</td></tr>`).join('')}
      <tr class="total"><td>Total charged to card</td><td data-testid="card-total">${money(quote.cardCharge)}</td></tr>
      ${usingPoints ? `<tr><td>Points redeemed</td><td>${pts(quote.pointsCharge)}</td></tr>` : `<tr><td class="small muted">Points you'll earn after travel (${esc(u.rewards.tier)})</td><td class="small muted">${pts(quote.earn)}</td></tr>`}
    </table>
    <input type="hidden" name="expectedCardCharge" value="${quote.cardCharge}"><input type="hidden" name="expectedPoints" value="${quote.pointsCharge}">
    ${quote.cardCharge > 0 ? `<h3 style="margin-top:16px">Card</h3>
      ${u.cards.map((c, k) => `<label style="display:block"><input type="radio" name="cardId" value="${esc(c.id)}" ${(c.default || k === 0) ? 'checked' : ''}> ${esc(c.brand)} ending ${esc(c.last4)} <span class="small muted">exp ${esc(c.exp.slice(5))}/${esc(c.exp.slice(2, 4))}</span></label>`).join('')}
      <label style="display:block"><input type="radio" name="cardId" value="new" ${u.cards.length ? '' : 'checked'}> Use a new card</label>
      <div class="grid" style="margin-top:8px">
        <label class="f">Card number<input type="text" name="cardNumber" inputmode="numeric" autocomplete="off"></label>
        <div class="grid g3"><label class="f">Exp (MM/YY)<input type="text" name="cardExp" placeholder="MM/YY"></label><label class="f">CVV<input type="text" name="cardCvv"></label><label class="f">ZIP<input type="text" name="cardZip"></label></div>
        <label class="f">Name on card<input type="text" name="cardName"></label>
        <label class="small"><input type="checkbox" name="cardSave"> Save card to my account</label>
      </div>` : '<p class="small muted">No card payment needed.</p>'}
    <label class="small" style="display:block;margin:14px 0"><input type="checkbox" name="agree" required data-testid="agree"> I agree to the fare rules and terms of carriage.</label>
    <button class="btn" type="submit" style="width:100%" data-testid="purchase">PURCHASE</button>
  </form></div></div>`;
  return layout(ctx, { title: 'Review and Pay', body, nav: 'book' });
}

function companionBlock(ctx, cart, quote) {
  const list = availableCoupons(ctx.state, ctx.user, 'companion');
  const applied = cart.payment?.companionCouponId;
  if (!list.length && !applied) return '';
  const idx = companionIndex(quote.passengers);
  return `<h3>Companion coupon</h3>${applied
    ? `<p class="small">Coupon ${esc(applied)} applied: passenger ${quote.companion ? quote.companion.paxIndex + 1 : '?'} travels free.</p><form method="post" action="/cart/coupon"><input type="hidden" name="couponId" value=""><button class="btn sm alt" type="submit">Remove coupon</button></form>`
    : idx < 0
      ? '<p class="small muted">You have a companion coupon. It needs a second passenger age 13 or older.</p>'
      : `<form class="flex" method="post" action="/cart/coupon" data-testid="companion-form"><select name="couponId">${list.map((c) => `<option value="${esc(c.id)}">${esc(c.id)} (exp ${esc(c.expires)})</option>`).join('')}</select><button class="btn sm alt" type="submit">Apply companion coupon</button></form><p class="small muted">${esc(COUPON_NOTE.companion)}</p>`}
    <hr style="border:0;border-top:1px solid var(--line);margin:16px 0">`;
}

// ---------------------------------------------------------------- trips
const STATUS_TAG = { Confirmed: 'ok', Completed: '', Cancelled: 'bad', 'Partially cancelled': 'warn', 'Action needed': 'bad' };
export function tripsPage(ctx, { tab }) {
  const all = Object.values(ctx.state.reservations).filter((r) => r.userId === ctx.user.id).sort((a, b) => (a.legs[0].depLocal < b.legs[0].depLocal ? -1 : 1));
  const groups = {
    upcoming: all.filter((r) => ['Confirmed', 'Partially cancelled', 'Action needed'].includes(reservationStatus(ctx.state, r))),
    past: all.filter((r) => reservationStatus(ctx.state, r) === 'Completed').reverse(),
    cancelled: all.filter((r) => reservationStatus(ctx.state, r) === 'Cancelled'),
  };
  const list = groups[tab] || groups.upcoming;
  const body = `<div class="flex between"><h1>My Trips</h1><form class="flex" method="get" action="/trips/find"><input type="text" name="id" placeholder="Reservation number"><button class="btn sm alt">Find</button></form></div>
  <div class="tabs">${['upcoming', 'past', 'cancelled'].map((k) => `<a href="/trips?tab=${k}" class="${(tab || 'upcoming') === k ? 'on' : ''}">${k[0].toUpperCase() + k.slice(1)} (${groups[k].length})</a>`).join('')}</div>
  ${list.length ? '' : '<div class="card muted">No trips here.</div>'}
  ${list.map((r) => {
    const st = reservationStatus(ctx.state, r);
    const first = r.legs[0];
    return `<a class="card trip" href="/trips/${r.id}" style="text-decoration:none;color:inherit;display:grid" data-testid="trip-${r.id}"><div>
      <div class="muted small">RESERVATION ${r.id}</div>
      <div class="big">${esc(short(first.from))} → ${esc(short(first.to))}${r.legs.length === 2 ? ' (round trip)' : ''}</div>
      <div class="small">${r.legs.map((l) => `${esc(fmtStamp(l.depLocal))} · ${esc(l.route)} ${esc(l.trainNo)} · ${esc(l.product)}${l.status === 'cancelled' ? ' (cancelled)' : ''}`).join('<br>')}</div>
      <div class="small muted">${r.passengers.length} passenger${r.passengers.length === 1 ? '' : 's'}</div></div>
      <div><span class="tag ${STATUS_TAG[st] || ''}">${st}</span></div></a>`;
  }).join('')}`;
  return layout(ctx, { title: 'My Trips', body, nav: 'trips' });
}

const LEG_STATE = { upcoming: ['Confirmed', 'ok'], in_progress: ['On board / en route', 'blue'], completed: ['Traveled', ''], cancelled: ['Cancelled', 'bad'], train_cancelled: ['Train cancelled by Amtrak', 'bad'] };
export function tripPage(ctx, { res, isNew }) {
  const st = reservationStatus(ctx.state, res);
  const sumKey = (k) => res.legs.reduce((s, l) => s + (l.paid[k] || 0), 0);
  const cardTx = [];
  for (const c of [...ctx.user.cards, ...Object.values(ctx.state.unsavedCards || {})]) for (const t of c.transactions) if (t.resId === res.id) cardTx.push({ ...t, card: `${c.brand} ${c.last4}` });
  const vouchersIssued = Object.values(ctx.state.vouchers).filter((v) => v.resId === res.id);
  const upgrades = availableCoupons(ctx.state, ctx.user, 'upgrade');
  const legs = res.legs.map((l) => {
    const ls = legState(ctx.state, l);
    const ev = ctx.state.runEvents[l.runId] || {};
    const run = parseRunId(l.runId);
    const canManage = ls === 'upcoming' || ls === 'train_cancelled';
    return `<div class="leg" data-testid="leg-${l.id}">
      <div class="flex between"><div class="muted small">${l.dir === 'out' ? 'DEPART' : 'RETURN'} · ${esc(fmtDay(l.depLocal.slice(0, 10)))} · Segment ${l.id}</div><span class="tag ${LEG_STATE[ls][1]}">${LEG_STATE[ls][0]}</span></div>
      <div class="big">${t12(l.depLocal)} ${esc(short(l.from))} → ${t12(l.arrLocal)}${dayPlus(l.depLocal, l.arrLocal)} ${esc(short(l.to))}</div>
      <div class="small">${esc(l.route)} ${esc(l.trainNo)} · <b>${esc(l.product)}</b> · ${esc(stationName(l.from))} to ${esc(stationName(l.to))}</div>
      ${ev.delayMin && ls !== 'cancelled' ? `<div class="alert warn small">Train ${esc(l.trainNo)} is running about ${ev.delayMin} minutes late (${esc(ev.reason)}).</div>` : ''}
      ${ls === 'train_cancelled' ? `<div class="alert err small">Amtrak cancelled this train (${esc(ev.reason)}). Change to another train at no cost, or cancel for a full refund.</div>` : ''}
      <div class="small">Seats: ${Object.keys(l.seats || {}).length ? Object.entries(l.seats).map(([i, s]) => `${esc(res.passengers[i].first)} ${s}`).join(', ') : run.features.seatSelection.includes(l.cls) ? 'Not selected' : 'Unassigned coach/business seating'}
      ${l.addons.length ? ` · Add-ons: ${l.addons.map((a) => `${ADDONS[a.type].label} (${esc(res.passengers[a.paxIndex].first)})`).join(', ')}` : ''}</div>
      ${l.status === 'cancelled' && l.refund ? `<div class="small muted">Cancelled ${esc(fmtStamp(l.cancelledAt))}: ${esc(l.refund.reason)}. Card refund ${money(l.refund.toCard)}, eVoucher ${money(l.refund.toVoucher)}${l.refund.voucherCode ? ` (${esc(l.refund.voucherCode)})` : ''}, points returned ${l.refund.toPoints}, fee ${money(l.refund.fee)}${l.refund.pointsFee ? ` + ${l.refund.pointsFee} pts` : ''}.</div>` : ''}
      <div class="flex wrapf" style="margin-top:8px">
        ${canManage ? `<a class="btn sm alt" href="/trips/${res.id}/change?leg=${l.id}" data-testid="change-${l.id}">Change trip</a><a class="btn sm alt" href="/trips/${res.id}/cancel?legs=${l.id}" data-testid="cancel-${l.id}">Cancel segment</a>` : ''}
        ${canManage && run.features.seatSelection.includes(l.cls) ? `<a class="btn sm alt" href="/trips/${res.id}/seats?leg=${l.id}">Select seats</a>` : ''}
        ${ls === 'upcoming' && l.cls === 'coach' && run.classes.includes('business') && upgrades.length ? `<form method="post" action="/trips/${res.id}/upgrade" class="flex" data-testid="upgrade-${l.id}"><input type="hidden" name="leg" value="${l.id}"><select name="couponId">${upgrades.map((c) => `<option value="${esc(c.id)}">Upgrade coupon ${esc(c.id)} (exp ${esc(c.expires)})</option>`).join('')}</select><button class="btn sm alt" type="submit">Upgrade to Business</button></form>` : ''}
        <a class="btn sm alt" href="/status?train=${esc(l.trainNo)}&date=${esc(l.runDay)}">Train status</a>
      </div></div>`;
  }).join('');
  const anyActive = res.legs.some((l) => ['upcoming', 'train_cancelled'].includes(legState(ctx.state, l)));
  const body = `${isNew ? `<div class="alert ok" role="status" data-testid="booked">Your trip is booked! Confirmation ${res.id} was emailed to ${esc(ctx.user.email)}.</div>` : ''}
  <div class="flex between"><div><div class="muted small">RESERVATION NUMBER</div><h1 data-testid="reservation-number">${res.id}</h1></div><div><span class="tag ${STATUS_TAG[st] || ''}" data-testid="reservation-status">${st}</span></div></div>
  <div class="cols"><div>
    <div class="card"><h2>Itinerary</h2>${legs}
    <div class="flex" style="margin-top:8px"><a class="btn sm" href="/trips/${res.id}/eticket">View eTicket</a>${anyActive && res.legs.filter((l) => l.status === 'active').length > 1 ? `<a class="btn sm danger" href="/trips/${res.id}/cancel">Cancel entire trip</a>` : ''}</div></div>
    <div class="card"><h2>Travelers</h2><table class="t">${res.passengers.map((p, i) => `<tr><td>${i + 1}. ${esc(p.first)} ${esc(p.last)}</td><td>${esc(PAX_TYPES[p.type].label)}</td><td class="small muted">${esc(p.dob || '')}</td></tr>`).join('')}</table></div>
    <div class="card"><h2>History</h2><table class="t">${res.history.map((h) => `<tr><td class="nowrap small">${esc(fmtStamp(h.at))}</td><td class="small"><b>${esc(h.action)}</b> ${esc(h.detail)}</td></tr>`).join('')}</table></div>
  </div><div>
    <div class="card"><h2>Payment</h2>
    <table class="sum-table" style="width:100%">
      <tr><td>Paid with</td><td>${res.payMethod === 'points' ? 'Guest Rewards points' : res.card ? `${esc(res.card.brand)} ${esc(res.card.last4)}` : 'eVoucher'}</td></tr>
      <tr><td>Fare value held</td><td>${res.payMethod === 'points' ? pts(sumKey('points')) : money(sumKey('card') + sumKey('voucher'))}</td></tr>
      <tr><td>Booked</td><td>${esc(fmtStamp(res.createdAt))}</td></tr>
      ${res.companionCoupon ? `<tr><td>Companion coupon</td><td>${esc(res.companionCoupon.couponId)} (passenger ${res.companionCoupon.paxIndex + 1})</td></tr>` : ''}
      <tr><td>Points to earn</td><td>${pts(res.legs.reduce((n, l) => n + (l.pointsPosted ? 0 : l.pointsEarned || 0), 0))} pending · ${pts(res.legs.reduce((n, l) => n + (l.pointsPosted ? l.pointsEarned : 0), 0))} posted</td></tr>
    </table>
    <h3 style="margin-top:12px">Card activity</h3>${cardTx.length ? `<table class="t small">${cardTx.map((t) => `<tr><td>${esc(fmtStamp(t.at))}</td><td>${esc(t.card)}</td><td class="right">${money(t.amountCents)}</td></tr>`).join('')}</table>` : '<p class="small muted">None</p>'}
    ${vouchersIssued.length ? `<h3>eVouchers issued</h3><ul class="small">${vouchersIssued.map((v) => `<li>${esc(v.code)}: ${money(v.originalCents)} (balance ${money(v.balanceCents)}, expires ${esc(v.expires)})</li>`).join('')}</ul>` : ''}
    </div>
    <div class="card small"><h3>Need help?</h3>${COMMON_RULES.map((x) => `<p>${esc(x)}</p>`).join('')}</div>
  </div></div>`;
  return layout(ctx, { title: `Reservation ${res.id}`, body, nav: 'trips' });
}

export function cancelPage(ctx, { res, quote, legIds, option, error }) {
  const active = res.legs.filter((l) => ['upcoming', 'train_cancelled'].includes(legState(ctx.state, l)));
  const anyOption = quote && quote.lines.some((l) => l.optionApplies);
  const body = `<h1>Cancel reservation ${res.id}</h1>
  ${error ? `<div class="alert err" role="alert">${esc(error)}</div>` : ''}
  <form class="card" method="get" action="/trips/${res.id}/cancel" data-testid="cancel-select">
    <h3>Which segments?</h3>
    ${active.map((l) => `<label style="display:block"><input type="checkbox" name="legs" value="${l.id}" ${legIds.includes(l.id) ? 'checked' : ''}> ${l.id}: ${esc(fmtStamp(l.depLocal))} ${esc(short(l.from))} → ${esc(short(l.to))} · ${esc(l.route)} ${esc(l.trainNo)} · ${esc(l.product)}</label>`).join('') || '<p class="muted">Nothing left to cancel.</p>'}
    ${anyOption ? `<h3 style="margin-top:12px">Refund method (Value fares)</h3>
      <label style="display:block"><input type="radio" name="option" value="refund" ${option === 'refund' ? 'checked' : ''}> Refund to original payment (25% fee)</label>
      <label style="display:block"><input type="radio" name="option" value="evoucher" ${option === 'evoucher' ? 'checked' : ''}> eVoucher for the full amount (no fee)</label>` : `<input type="hidden" name="option" value="${esc(option)}">`}
    <button class="btn sm alt" type="submit" style="margin-top:10px">Update refund quote</button>
  </form>
  ${quote ? `<div class="card" data-testid="cancel-quote"><h3>Refund summary</h3>
    <table class="t">${quote.lines.map((l) => `<tr><td>${l.legId}</td><td>${esc(l.reason)}</td><td>Card ${money(l.toCard)}</td><td>eVoucher ${money(l.toVoucher)}</td><td>Points ${l.toPoints}</td><td>Fee ${money(l.fee)}${l.pointsFee ? ` + ${l.pointsFee} pts` : ''}</td></tr>`).join('')}</table>
    <table class="sum-table" style="width:340px;margin-top:10px">
      <tr><td>Refund to ${quote.card ? `${esc(quote.card.brand)} ${esc(quote.card.last4)}` : 'card'}</td><td data-testid="refund-card">${money(quote.refundToCardCents)}</td></tr>
      <tr><td>New eVoucher</td><td data-testid="refund-voucher">${money(quote.eVoucherCents)}</td></tr>
      <tr><td>Points returned</td><td>${quote.pointsReturned.toLocaleString()}</td></tr>
      <tr><td>Earned points removed</td><td>${quote.pointsRevoked.toLocaleString()}</td></tr>
      <tr class="total"><td>Cancellation fee</td><td>${money(quote.feeCents)}</td></tr>
    </table>
    <form method="post" action="/trips/${res.id}/cancel" style="margin-top:14px">${quote.lines.map((l) => `<input type="hidden" name="legs" value="${l.legId}">`).join('')}<input type="hidden" name="option" value="${esc(option)}">
      <div class="flex"><a class="btn alt" href="/trips/${res.id}">Keep my trip</a><button class="btn danger" type="submit" data-testid="confirm-cancel">Confirm cancellation</button></div></form></div>` : ''}`;
  return layout(ctx, { title: 'Cancel Trip', body, nav: 'trips' });
}

export function changeReviewPage(ctx, { res, q, sel, error }) {
  const leg = res.legs.find((l) => l.id === q.legId);
  const n = q.newLeg;
  const pointsMode = res.payMethod === 'points';
  const body = `<h1>Review your change</h1>
  ${error ? `<div class="alert err" role="alert">${esc(error)}</div>` : ''}
  <div class="grid g2"><div class="card"><h3>Current</h3><div class="big">${t12(leg.depLocal)} → ${t12(leg.arrLocal)}</div><div class="small">${esc(fmtDay(leg.depLocal.slice(0, 10)))} · ${esc(leg.route)} ${esc(leg.trainNo)} · ${esc(leg.product)} · ${pointsMode ? pts(leg.pointsCost) : money(leg.fareCents)}</div></div>
  <div class="card"><h3>New</h3><div class="big">${t12(n.seg.depLocal)} → ${t12(n.seg.arrLocal)}</div><div class="small">${esc(fmtDay(n.seg.depLocal.slice(0, 10)))} · ${esc(n.route)} ${esc(n.trainNo)} · ${esc(n.product)} · ${pointsMode ? pts(n.pointsCost) : money(n.fareCents)}</div></div></div>
  <form class="card" method="post" action="/trips/${res.id}/change/confirm" data-testid="change-confirm">
    ${q.waived ? '<div class="alert info small">Your original train was cancelled by Amtrak, so the change fee and any fare difference are waived.</div>' : ''}
    <table class="sum-table" style="width:360px">${pointsMode
      ? `<tr><td>Fare difference</td><td>${q.diffPoints.toLocaleString()} pts</td></tr><tr><td>Change fee</td><td>${q.feePoints.toLocaleString()} pts</td></tr><tr class="total"><td>${q.netPoints >= 0 ? 'Points due' : 'Points returned'}</td><td>${Math.abs(q.netPoints).toLocaleString()} pts</td></tr>`
      : `<tr><td>Fare difference</td><td>${money(q.diffCents)}</td></tr><tr><td>Change fee</td><td>${money(q.feeCents)}</td></tr><tr class="total"><td>Amount due</td><td data-testid="change-due">${money(q.chargeCents)}</td></tr>${q.creditCents ? `<tr><td>Credit</td><td>${money(q.creditCents)} as ${q.creditTo === 'card' ? 'card refund' : 'eVoucher'}</td></tr>` : ''}`}</table>
    <input type="hidden" name="leg" value="${esc(q.legId)}"><input type="hidden" name="runId" value="${esc(sel.runId)}"><input type="hidden" name="cls" value="${esc(sel.cls)}"><input type="hidden" name="fare" value="${esc(sel.fare)}"><input type="hidden" name="expectedCharge" value="${q.chargeCents}">
    ${q.chargeCents > 0 ? `<h3 style="margin-top:12px">Pay with</h3>${ctx.user.cards.map((c, k) => `<label style="display:block"><input type="radio" name="cardId" value="${esc(c.id)}" ${(res.card && res.card.id === c.id) || (!res.card && k === 0) ? 'checked' : ''}> ${esc(c.brand)} ending ${esc(c.last4)}</label>`).join('')}` : ''}
    <p class="small muted">Seat assignments on the old train are released. ${n.run.features.seatSelection.includes(n.cls) ? 'You can choose new seats after the change.' : ''}</p>
    <div class="flex"><a class="btn alt" href="/trips/${res.id}/change?leg=${esc(q.legId)}">Back</a><button class="btn" type="submit">Confirm change</button></div>
  </form>`;
  return layout(ctx, { title: 'Review Change', body, nav: 'trips' });
}

export function eticketPage(ctx, { res }) {
  const body = `<h1>eTicket</h1>${res.legs.filter((l) => l.status === 'active').map((l) => `<div class="ticket" style="margin-bottom:14px"><div class="flex between"><div><div class="muted small">RESERVATION</div><div class="big">${res.id}</div></div><div class="right"><div class="muted small">TRAIN</div><div class="big">${esc(l.trainNo)}</div></div></div>
    <div class="barcode" aria-label="barcode ${res.id}-${l.id}"></div>
    <div><b>${esc(stationName(l.from))}</b> → <b>${esc(stationName(l.to))}</b></div><div>${esc(fmtStamp(l.depLocal))} – ${esc(fmtStamp(l.arrLocal))}</div><div>${esc(l.route)} · ${esc(l.product)}</div>
    <table class="t small" style="margin-top:8px">${res.passengers.map((p, i) => `<tr><td>${esc(p.first)} ${esc(p.last)}</td><td>${esc(PAX_TYPES[p.type].label)}</td><td>${esc(l.seats?.[i] || '')}</td></tr>`).join('')}</table></div>`).join('') || '<p class="muted">No active segments.</p>'}
  <a class="btn alt" href="/trips/${res.id}">Back to trip</a>`;
  return layout(ctx, { title: `eTicket ${res.id}`, body, nav: 'trips' });
}

// ---------------------------------------------------------------- status, account, misc
export function statusPage(ctx, { train, date, status, error }) {
  const body = `<h1>Train Status</h1>
  <form class="card flex wrapf" method="get" action="/status"><label class="f">Train number<input type="text" name="train" value="${esc(train || '')}" placeholder="e.g. 2154"></label><label class="f">Date (train's origin date)<input type="date" name="date" value="${esc(date || ctx.state.clock.slice(0, 10))}"></label><button class="btn" type="submit" style="align-self:flex-end">Check status</button></form>
  ${error ? `<div class="alert err">${esc(error)}</div>` : ''}
  ${status ? `<div class="card" data-testid="train-status"><div class="flex between"><h2>${esc(status.route)} ${esc(status.trainNo)} · ${esc(fmtDay(status.day))}</h2><span class="tag ${status.overall.startsWith('Cancel') ? 'bad' : status.delayMin ? 'warn' : 'ok'}">${esc(status.overall)}</span></div>
    ${status.reason ? `<p class="muted">Reason: ${esc(status.reason)}</p>` : ''}
    <table class="t"><tr><th>Station</th><th>Scheduled</th><th>Estimated</th><th>Track</th><th>Status</th></tr>${status.stops.map((s) => `<tr><td>${esc(s.name)} (${s.code})</td><td>${esc(fmtStamp(s.scheduledLocal))} ${tzAbbr(s.code)}</td><td>${esc(fmtStamp(s.estimatedLocal))}</td><td>${esc(s.track || '—')}</td><td>${esc(s.status)}</td></tr>`).join('')}</table></div>` : ''}`;
  return layout(ctx, { title: 'Train Status', body, nav: 'status' });
}

export function loginPage(ctx, { next, error }) {
  const body = `<div style="max-width:420px;margin:20px auto"><h1>Sign In</h1>${error ? `<div class="alert err" role="alert">${esc(error)}</div>` : ''}
  <form class="card" method="post" action="/login" data-testid="login-form"><input type="hidden" name="next" value="${esc(next || '/')}">
  <label class="f">Email or Guest Rewards number<input type="text" name="email" autocomplete="username" required></label><br>
  <label class="f">Password<input type="password" name="password" autocomplete="current-password" required></label><br>
  <button class="btn" type="submit" style="width:100%">Sign In</button></form></div>`;
  return layout(ctx, { title: 'Sign In', body });
}

export function rewardsPage(ctx, { pending }) {
  const u = ctx.user;
  const r = u.rewards;
  const tier = tierOf(r.tier);
  const nt = nextTier(r.tier);
  const pct = nt ? Math.min(100, Math.round((r.tqp / nt.tqp) * 100)) : 100;
  const yr = r.yearly && r.yearly.year === ctx.state.clock.slice(0, 4) ? r.yearly : { bought: 0, shared: 0 };
  const coupons = r.coupons || [];
  const today = ctx.state.clock.slice(0, 10);
  const body = `<h1>Guest Rewards</h1>
  <div class="grid g4">
    <div class="card"><div class="muted small">MEMBER NUMBER</div><div class="big" data-testid="member-number">${esc(r.number)}</div><div class="small muted">Member since ${esc(r.memberSince || '')}</div></div>
    <div class="card"><div class="muted small">POINTS BALANCE</div><div class="big" data-testid="points-balance">${pts(r.points)}</div><div class="small muted">≈ ${money(Math.round(r.points * POINT_VALUE_CENTS))} toward Value fares</div></div>
    <div class="card"><div class="muted small">PENDING (POSTS AFTER TRAVEL)</div><div class="big" data-testid="points-pending">${pts(pending)}</div></div>
    <div class="card"><div class="muted small">TIER</div><div class="big" data-testid="tier">${esc(r.tier)}</div><div class="small muted">${tier.bonus ? `+${Math.round(tier.bonus * 100)}% bonus points on travel` : 'Base earning'}</div></div>
  </div>
  <div class="card"><h2>Tier progress ${esc(ctx.state.clock.slice(0, 4))}</h2>
    <div style="background:#e3e8ec;border-radius:6px;height:14px;overflow:hidden"><div style="background:var(--navy);height:14px;width:${pct}%"></div></div>
    <p class="small">${r.tqp.toLocaleString()} tier qualifying points${nt ? ` · ${(nt.tqp - r.tqp).toLocaleString()} more to reach <b>${esc(nt.name)}</b>` : ' · highest tier reached'}.</p>
    <table class="t small"><tr><th>Tier</th><th>Qualifying points</th><th>Bonus</th><th>Coupons on reaching tier</th></tr>${TIERS.map((t) => `<tr${t.name === r.tier ? ' style="font-weight:700"' : ''}><td>${esc(t.name)}</td><td>${t.tqp.toLocaleString()}</td><td>${Math.round(t.bonus * 100)}%</td><td>${t.coupons.map((c) => `${c.n} ${c.type}`).join(', ') || '—'}</td></tr>`).join('')}</table></div>
  <div class="card"><h2>Coupons</h2>${coupons.length ? `<table class="t" data-testid="coupons"><tr><th>Coupon</th><th>Type</th><th>Status</th><th>Expires</th><th>How to use</th></tr>${coupons.map((c) => `<tr><td>${esc(c.id)}</td><td>${c.type === 'upgrade' ? 'Upgrade' : 'Companion'}</td><td>${c.status === 'used' ? `Used on ${esc(c.usedOn)}` : c.expires < today ? 'Expired' : '<span class="tag ok">Available</span>'}</td><td>${esc(c.expires)}</td><td class="small">${esc(COUPON_NOTE[c.type])} ${c.type === 'upgrade' ? 'Use it from a Coach segment in My Trips.' : 'Apply it on the Review & Pay page.'}</td></tr>`).join('')}</table>` : '<p class="muted">No coupons. Reach Select or higher to receive upgrade and companion coupons.</p>'}</div>
  <div class="grid g2">
  <form class="card" method="post" action="/rewards/buy" data-testid="buy-points"><h2>Buy points</h2>
    <p class="small">${BUY_CENTS_PER_POINT.toFixed(1)}¢ per point, in multiples of 1,000. Limit ${BUY_MAX_PER_YEAR.toLocaleString()} per calendar year (bought this year: ${yr.bought.toLocaleString()}). Points redeem at about ${POINT_VALUE_CENTS}¢ each, so buy only to top up a redemption.</p>
    <label class="f">Points<select name="points">${[1000, 2000, 3000, 5000, 10000, 15000, 20000, 30000, 50000].map((n) => `<option value="${n}">${n.toLocaleString()} points — ${money(Math.round(n * BUY_CENTS_PER_POINT))}</option>`).join('')}</select></label>
    <label class="f" style="margin-top:8px">Card<select name="cardId">${u.cards.map((c) => `<option value="${esc(c.id)}">${esc(c.brand)} ending ${esc(c.last4)}</option>`).join('')}</select></label>
    <button class="btn" type="submit" style="margin-top:12px">Buy points</button></form>
  <form class="card" method="post" action="/rewards/share" data-testid="share-points"><h2>Share points</h2>
    <p class="small">Send points to another member. Minimum ${SHARE_MIN}, multiples of 100. Limit ${SHARE_MAX_PER_YEAR.toLocaleString()} per calendar year (shared this year: ${yr.shared.toLocaleString()}). Sharing cannot be undone.</p>
    <div class="grid g2"><label class="f">Member number<input type="text" name="toNumber"></label><label class="f">Member last name<input type="text" name="toLastName"></label></div>
    <label class="f" style="margin-top:8px">Points<input type="number" name="points" min="${SHARE_MIN}" step="100"></label>
    <button class="btn" type="submit" style="margin-top:12px">Share points</button></form>
  </div>
  <div class="card"><h2>Activity</h2><table class="t" data-testid="points-activity"><tr><th>Date</th><th>Description</th><th class="right">Points</th><th class="right">Balance</th></tr>${[...r.activity].reverse().map((a) => `<tr><td class="nowrap">${esc(fmtStamp(a.at))}</td><td>${esc(a.desc)}${a.resId ? ` · <a href="/trips/${esc(a.resId)}">${esc(a.resId)}</a>` : ''}</td><td class="right">${a.points > 0 ? '+' : ''}${a.points.toLocaleString()}</td><td class="right">${a.balance.toLocaleString()}</td></tr>`).join('')}</table></div>
  <div class="card small"><h3>How points work</h3><p>Earn ${EARN_PER_DOLLAR} points per $1 of fare paid by card or eVoucher, plus your tier bonus. Points post to your balance after you travel and are removed if the trip is cancelled. Tier qualifying points count base points from travel only.</p><p>Redeem points for any fare: the points price is based on the Value fare of the class you pick, so redeeming on a Saver fare usually gives less value per point than paying cash. Points used for a trip are returned on cancellation according to the fare rules.</p></div>`;
  return layout(ctx, { title: 'Guest Rewards', body, nav: 'rewards' });
}

export function accountPage(ctx, { error }) {
  const u = ctx.user;
  const vouchers = Object.values(ctx.state.vouchers).filter((v) => v.userId === u.id);
  const today = ctx.state.clock.slice(0, 10);
  const body = `<h1>My Account</h1>${error ? `<div class="alert err">${esc(error)}</div>` : ''}
  <div class="grid g2">
  <div class="card"><h2>Profile</h2><table class="t"><tr><td>Name</td><td>${esc(u.first)} ${esc(u.last)}</td></tr><tr><td>Email</td><td>${esc(u.email)}</td></tr><tr><td>Phone</td><td>${esc(u.phone)}</td></tr><tr><td>Address</td><td>${esc(u.address || '')}</td></tr><tr><td>Guest Rewards</td><td>${esc(u.rewards.number)} · ${pts(u.rewards.points)}</td></tr></table></div>
  <div class="card"><h2>eVouchers</h2>${vouchers.length ? `<table class="t" data-testid="vouchers"><tr><th>Code</th><th>Balance</th><th>Expires</th><th>Source</th></tr>${vouchers.map((v) => `<tr><td>${esc(v.code)}</td><td>${money(v.balanceCents)} <span class="small muted">of ${money(v.originalCents)}</span></td><td>${esc(v.expires)} ${v.expires < today ? '<span class="tag bad">Expired</span>' : ''}</td><td class="small">${esc(v.source)}</td></tr>`).join('')}</table>` : '<p class="muted">No eVouchers.</p>'}</div>
  <div class="card"><h2>Payment methods</h2><table class="t">${u.cards.map((c) => `<tr><td>${esc(c.brand)} ending ${esc(c.last4)}${c.default ? ' <span class="tag">Default</span>' : ''}</td><td class="small">exp ${esc(c.exp)}</td><td class="small">Balance ${money(c.balanceCents)}</td><td><a href="/account/cards/${esc(c.id)}">Activity</a></td><td><form method="post" action="/account/cards/${esc(c.id)}/delete"><button class="btn sm alt">Remove</button></form></td></tr>`).join('')}</table></div>
  <div class="card"><h2>Saved travelers</h2><table class="t">${(u.travelers || []).map((t) => `<tr><td>${esc(t.first)} ${esc(t.last)}</td><td>${esc(PAX_TYPES[t.type].label)}</td><td class="small">${esc(t.dob || '')}</td><td><form method="post" action="/account/travelers/${esc(t.id)}/delete"><button class="btn sm alt">Remove</button></form></td></tr>`).join('')}</table>
    <form method="post" action="/account/travelers" class="grid g4" style="margin-top:10px"><input type="text" name="first" placeholder="First"><input type="text" name="last" placeholder="Last"><select name="type">${PAX_ORDER.map((k) => `<option value="${k}">${PAX_TYPES[k].label}</option>`).join('')}</select><input type="date" name="dob"><button class="btn sm alt">Add traveler</button></form></div>
  </div>`;
  return layout(ctx, { title: 'My Account', body });
}

export function cardPage(ctx, { card }) {
  const body = `<h1>${esc(card.brand)} ending ${esc(card.last4)}</h1><div class="card"><p>Current balance <b data-testid="card-balance">${money(card.balanceCents)}</b> · Credit limit ${money(card.limitCents)}</p>
  <table class="t"><tr><th>Date</th><th>Description</th><th class="right">Amount</th></tr>${[...card.transactions].reverse().map((t) => `<tr><td>${esc(fmtStamp(t.at))}</td><td>${esc(t.desc)}</td><td class="right">${money(t.amountCents)}</td></tr>`).join('') || '<tr><td colspan=3 class="muted">No activity</td></tr>'}</table></div><a href="/account">Back to account</a>`;
  return layout(ctx, { title: 'Card Activity', body });
}

export function stationsPage(ctx, { q }) {
  const list = q ? STATION_LIST.filter((s) => (s.name + ' ' + s.code).toLowerCase().includes(q.toLowerCase())) : STATION_LIST;
  const body = `<h1>Stations</h1><form class="flex" method="get"><input type="text" name="q" value="${esc(q || '')}" placeholder="Search stations"><button class="btn sm alt">Search</button></form>
  <div class="card" style="margin-top:12px"><table class="t"><tr><th>Code</th><th>Station</th><th>Time zone</th></tr>${list.map((s) => `<tr><td>${s.code}</td><td>${esc(s.name)}</td><td>${tzAbbr(s.code)}</td></tr>`).join('')}</table></div>`;
  return layout(ctx, { title: 'Stations', body });
}

export function helpPage(ctx) {
  const body = `<h1>Fares &amp; Policies</h1>${Object.values(FARES).map((f) => `<div class="card"><h2>${f.label}</h2><p>${esc(f.summary)}</p><ul>${f.rules.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`).join('')}
  <div class="card"><h2>All fares</h2><ul>${COMMON_RULES.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
  <div class="card"><h2>Passengers</h2><table class="t"><tr><th>Type</th><th>Eligibility</th><th>Discount</th></tr>${PAX_ORDER.map((k) => `<tr><td>${PAX_TYPES[k].label}</td><td>${PAX_TYPES[k].ages}</td><td>${k === 'infant' ? 'Free (lap)' : `${Math.round(PAX_TYPES[k].discount * 100)}%${PAX_TYPES[k].saverDiscount ? '' : ', not on Saver fares'}`}</td></tr>`).join('')}</table><p class="small">Children and infants must travel with a passenger age 13 or older. Maximum ${MAX_PASSENGERS} passengers per reservation.</p></div>
  <div class="card"><h2>Pets and bicycles</h2><p>${esc(ADDONS.pet.note)} ${money(ADDONS.pet.price)} per segment, up to ${ADDONS.pet.perRun} pets per train.</p><p>${esc(ADDONS.bike.note)} ${money(ADDONS.bike.price)} per segment, up to ${ADDONS.bike.perRun} bicycles per train.</p></div>
  <div class="card"><h2>Guest Rewards</h2><p>Earn 2 points per dollar on fares paid by card or eVoucher. Redeem at about ${POINT_VALUE_CENTS}¢ per point based on the Value fare.</p></div>`;
  return layout(ctx, { title: 'Policies', body });
}

export function notFoundPage(ctx, msg = 'Page not found.') {
  return layout(ctx, { title: 'Not Found', body: `<div class="card"><h1>Sorry</h1><p>${esc(msg)}</p><a href="/">Go to homepage</a></div>` });
}

export function inboxPage(ctx, { emails, userId }) {
  const users = Object.values(ctx.state.users);
  const body = `<h1>Simulated inbox (platform view)</h1><p class="muted">Emails the site sent. Not part of the Amtrak site; used to check confirmations until the shared Mail app is connected.</p>
  <form class="flex" method="get"><select name="user"><option value="">All users</option>${users.map((u) => `<option value="${u.id}" ${u.id === userId ? 'selected' : ''}>${esc(u.email)}</option>`).join('')}</select><button class="btn sm alt">Filter</button></form>
  ${[...emails].reverse().map((e) => `<div class="card"><div class="flex between"><b>${esc(e.subject)}</b><span class="small muted">${esc(fmtStamp(e.at))}</span></div><div class="small muted">To ${esc(e.to)} · ${esc(e.kind)}</div><div class="mail" style="margin-top:8px">${esc(e.text)}</div></div>`).join('')}`;
  return layout(ctx, { title: 'Inbox', body });
}

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';

let server;
let base;
before(async () => {
  server = createServer({ fixture: 'default' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const call = async (path, { body, token = 'tok_alex_7f3a9c', method } = {}) => {
  const r = await fetch(base + path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json() };
};

test('API: search, quote, order, cancel, and env endpoints', async () => {
  await call('/__env/reset', { body: { fixture: 'default' } });
  const s = await call('/api/search?from=WAS&to=NYP&date=2027-01-15&adult=2');
  assert.equal(s.status, 200);
  const train = s.body.results.find((r) => r.classes.some((c) => c.cls === 'coach' && c.options.some((o) => o.fare === 'FLEX' && o.available)));
  const order = {
    legs: [{ runId: train.runId, from: 'WAS', to: 'NYP', cls: 'coach', fare: 'FLEX' }],
    passengers: [{ first: 'Alex', last: 'Morgan', type: 'adult' }, { first: 'Jamie', last: 'Morgan', type: 'adult' }],
    payment: { method: 'card', cardId: 'c_visa' },
  };
  const q = await call('/api/orders/quote', { body: order });
  assert.equal(q.status, 200);
  const o = await call('/api/orders', { body: { ...order, expectedCardCharge: q.body.cardCharge } });
  assert.equal(o.status, 201);
  assert.equal(o.body.status, 'Confirmed');
  const id = o.body.id;

  const unauth = await call(`/api/reservations/${id}`, { token: null });
  assert.equal(unauth.status, 401);
  const other = await call(`/api/reservations/${id}`, { token: 'tok_sam_2b81d4' });
  assert.equal(other.status, 404);

  await call('/__env/clock', { body: { advanceMinutes: 60 * 30 } });
  const cq = await call(`/api/reservations/${id}/cancel/quote`, { body: {} });
  assert.equal(cq.body.refundToCardCents, q.body.cardCharge);
  const c = await call(`/api/reservations/${id}/cancel`, { body: {} });
  assert.equal(c.body.status, 'Cancelled');

  const mail = await call('/__env/emails?user=u_alex');
  assert.ok(mail.body.emails.some((e) => e.resId === id && e.kind === 'cancellation_confirmation'));

  const bad = await call('/api/orders', { body: { ...order, legs: [{ ...order.legs[0], fare: 'NOPE' }] } });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'invalid_fare');

  const reset = await call('/__env/reset', { body: {} });
  assert.equal(reset.body.clock, '2026-12-02T09:00');
  const gone = await call(`/api/reservations/${id}`);
  assert.equal(gone.status, 404);
});

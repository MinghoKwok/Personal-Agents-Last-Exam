// End-to-end walk through the web UI with Playwright (pre-installed Chromium).
// Usage: node scripts/e2e.mjs [baseUrl] [screenshotDir]
// Starts its own server when no baseUrl is given. Exits non-zero on failure.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { createServer } from '../src/server.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

let base = process.argv[2];
const shots = process.argv[3] || null;
let server;
if (!base) {
  server = createServer({ fixture: 'default' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
}
if (shots) mkdirSync(shots, { recursive: true });
const api = async (path, body) => {
  const r = await fetch(base + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  return r.json();
};
const assert = (c, msg) => {
  if (!c) throw new Error('ASSERT: ' + msg);
  console.log('  ok -', msg);
};

await api('/__env/reset', { fixture: 'default' });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
let n = 0;
const snap = async (name) => shots && page.screenshot({ path: `${shots}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: true });

try {
  console.log('1. sign in');
  await page.goto(base + '/login');
  await page.fill('input[name=email]', 'alex.morgan@example.com');
  await page.fill('input[name=password]', 'amtrak123');
  await page.click('button:has-text("Sign In")');
  assert((await page.textContent('header')).includes('Hi, Alex'), 'signed in as Alex');

  console.log('2. search NYP -> BOS one-way, 1 adult');
  await page.goto(base + '/');
  await snap('home');
  await page.fill('input[name=from]', 'New York Penn Station');
  await page.fill('input[name=to]', 'BOS');
  await page.fill('input[name=depart]', '2026-12-10');
  await page.click('[data-testid=find-trains]');
  await page.waitForSelector('[data-testid^=train-]');
  const trains = await page.locator('[data-testid^=train-]').count();
  assert(trains > 5, `results list ${trains} trains`);
  await snap('results');

  console.log('3. open Acela 2154 Business fares and select Value');
  await page.click('[data-testid=class-2154-business]');
  await page.waitForSelector('[data-testid=fares-2154-business]');
  await snap('fares');
  await page.click('[data-testid=fare-2154-business-VALUE] button:has-text("Select")');

  console.log('4. travelers (prefilled) + continue');
  await page.waitForSelector('[data-testid=travelers-form]');
  assert((await page.inputValue('input[name=first_0]')) === 'Alex', 'passenger 1 prefilled');
  await snap('travelers');
  await page.click('button:has-text("Continue")');

  console.log('5. seats: pick first window seat');
  await page.waitForSelector('[data-testid=seat-form]');
  const opt = await page.locator('[data-testid=seat-select-0] option', { hasText: 'Window' }).first().getAttribute('value');
  await page.selectOption('[data-testid=seat-select-0]', opt);
  await snap('seats');
  await page.click('button:has-text("Save seats")');

  console.log('6. review: apply eVoucher, pay with Visa');
  await page.waitForSelector('[data-testid=purchase-form]');
  await page.fill('[data-testid=voucher-input]', 'EV4F2K9XQ7');
  await page.click('button:has-text("Apply eVoucher")');
  await page.waitForSelector('text=eVoucher EV4F2K9XQ7 applied');
  const total = await page.textContent('[data-testid=card-total]');
  await snap('review');
  await page.check('[data-testid=agree]');
  await page.click('[data-testid=purchase]');
  await page.waitForSelector('[data-testid=booked]');
  const resId = (await page.textContent('[data-testid=reservation-number]')).trim();
  assert(/^[A-Z0-9]{6}$/.test(resId), `booked ${resId}, card charged ${total}`);
  await snap('confirmation');

  console.log('7. confirmation email + card charge');
  const state = await api('/__env/state');
  const mail = state.emails.find((e) => e.resId === resId && e.kind === 'booking_confirmation');
  assert(mail && mail.to === 'alex.morgan@example.com', 'confirmation email sent');
  const visa = state.users.u_alex.cards.find((c) => c.id === 'c_visa');
  assert(visa.transactions.some((t) => t.resId === resId), 'Visa charged');
  assert(state.vouchers.EV4F2K9XQ7.balanceCents === 0, 'eVoucher consumed');

  console.log('8. cancel within 24h -> full refund');
  await page.click('[data-testid=cancel-L1]');
  await page.waitForSelector('[data-testid=cancel-quote]');
  await snap('cancel-quote');
  await page.click('[data-testid=confirm-cancel]');
  await page.waitForSelector('text=Cancellation confirmed');
  assert((await page.textContent('[data-testid=reservation-status]')).includes('Cancelled'), 'reservation cancelled');
  await snap('cancelled');

  console.log('9. change existing Acela trip QTEC9Z-like reservation to a later train');
  const acela = Object.values((await api('/__env/state')).reservations).find((r) => r.legs[0].trainNo === '2154' && r.legs[0].status === 'active' && r.legs.length === 2);
  await page.goto(`${base}/trips/${acela.id}/change?leg=L1`);
  await page.click('[data-testid=class-2156-business]');
  await page.click('[data-testid=fare-2156-business-VALUE] button:has-text("Select")');
  await page.waitForSelector('[data-testid=change-confirm]');
  await snap('change-review');
  await page.click('button:has-text("Confirm change")');
  await page.waitForSelector('text=Your trip was changed to train 2156');
  await snap('changed');

  console.log('10. two adults, Regional Coach Value, companion coupon, then upgrade with coupon');
  await page.goto(`${base}/search?from=WAS&to=PHL&depart=2027-01-20&adult=2&trip=oneway`);
  await page.selectOption('select[name=route]', 'Northeast Regional');
  await page.click('button:has-text("Apply")');
  const coachCell = page.locator('[data-testid$=-coach]').first();
  const tid = await coachCell.getAttribute('data-testid');
  const trainNo = tid.split('-')[1];
  await coachCell.click();
  await page.click(`[data-testid=fare-${trainNo}-coach-VALUE] button:has-text("Select")`);
  await page.waitForSelector('[data-testid=travelers-form]');
  await page.selectOption('select[name=saved_1]', 't_jamie');
  await page.click('button:has-text("Continue")');
  await page.waitForSelector('[data-testid=companion-form]');
  await page.click('[data-testid=companion-form] button');
  await page.waitForSelector('text=Companion coupon CPCMP001 applied');
  await snap('companion-review');
  await page.check('[data-testid=agree]');
  await page.click('[data-testid=purchase]');
  await page.waitForSelector('[data-testid=booked]');
  const compId = (await page.textContent('[data-testid=reservation-number]')).trim();
  let st = await api('/__env/state');
  assert(st.reservations[compId].legs[0].pax[1].fareCents === 0, 'companion rides free');
  assert(st.users.u_alex.rewards.coupons.find((c) => c.id === 'CPCMP001').status === 'used', 'companion coupon used');
  await page.click('[data-testid=upgrade-L1] button');
  await page.waitForSelector('text=upgraded to Business');
  await snap('upgraded');
  st = await api('/__env/state');
  assert(st.reservations[compId].legs[0].cls === 'business', 'segment upgraded to Business');

  console.log('11. Guest Rewards: buy and share points');
  await page.goto(`${base}/rewards`);
  const before = await page.textContent('[data-testid=points-balance]');
  await page.selectOption('[data-testid=buy-points] select[name=points]', '2000');
  await page.click('[data-testid=buy-points] button');
  await page.waitForSelector('text=Purchased 2,000 points');
  await page.fill('[data-testid=share-points] input[name=toNumber]', '7009876543');
  await page.fill('[data-testid=share-points] input[name=toLastName]', 'Lee');
  await page.fill('[data-testid=share-points] input[name=points]', '1000');
  await page.click('[data-testid=share-points] button');
  await page.waitForSelector('text=Shared 1,000 points with Sam Lee');
  const after = await page.textContent('[data-testid=points-balance]');
  assert(parseInt(after.replace(/\D/g, '')) === parseInt(before.replace(/\D/g, '')) + 1000, `points ${before} -> ${after}`);
  await snap('rewards');

  console.log('12. train status + inbox');
  await page.goto(`${base}/status?train=2156&date=2026-12-18`);
  assert(await page.isVisible('[data-testid=train-status]'), 'status table shown');
  await page.goto(`${base}/__env/inbox?user=u_alex`);
  await snap('inbox');
  console.log('\nE2E PASSED');
} catch (e) {
  await snap('failure');
  console.error('E2E FAILED:', e.message);
  process.exitCode = 1;
} finally {
  await browser.close();
  server?.close();
}

# Amtrak environment

A resettable, simulated Amtrak booking site for personal-agent evaluation. The timetable is real (Amtrak's public GTFS feed); fares, seat inventory, payments, points and emails are simulated, and nothing is ever charged.

- **Network:** 518 stations, 44 routes, 488 trains and 27,662 train runs for travel dates from Dec 2, 2026 to Feb 28, 2027. Covers Acela, Northeast Regional, state corridor routes and long-distance sleeper trains.
- **Full purchase flow:** search, then fares, travelers and add-ons, then Acela seats, then card, eVoucher or Guest Rewards points payment, then the reservation.
- **After booking:** My Trips, change, cancel (partial or full), seat changes, eTicket, train status, eVouchers and card statements.
- **Guest Rewards:** points that post after travel, four tiers with bonus earning and automatic promotion, upgrade and companion coupons, paying with points, buying points and sharing points.
- **Agent interfaces:** a no-JavaScript web GUI for computer-use agents, a JSON API for tool-calling agents, and platform endpoints for reset, clock, event injection and state export.

See [ACTIONS.md](ACTIONS.md) for the full action space and the business rules.

## Run

Requires Node.js 20 or newer. There are no npm dependencies.

```bash
cd environments/amtrak
npm start            # http://127.0.0.1:8080
```

Environment variables:

| Variable | Default | Meaning |
| :-- | :-- | :-- |
| `PORT`, `HOST` | `8080`, `127.0.0.1` | Listen address |
| `FIXTURE` | `default` | File in `fixtures/` |
| `SEED` | fixture seed | Changes simulated demand and prices |
| `STATE_FILE` | none | Persist state across restarts |
| `ENV_ADMIN_TOKEN` | none | Require `x-env-token` on `/__env/*` |

Test accounts in the `default` fixture (password `amtrak123`):

- `alex.morgan@example.com` has five trips:
  - a trip completed this morning;
  - an upcoming Acela round trip with a seat;
  - a family Saver trip with a pet;
  - a cancelled Saver trip that produced an eVoucher;
  - an eVoucher that expires Dec 20.

  Alex is a Select Plus member with 18,797 points, two upgrade coupons and one companion coupon. The account also has two cards and three saved travelers.
- `sam.lee@example.com` is a student with one Value trip.

## Test

```bash
npm test                                   # rules and API (node:test)
node scripts/e2e.mjs "" /tmp/shots         # browser walk-through with screenshots
```

The browser walk-through covers this flow, checking state at each step:

1. Sign in and search.
2. Open Acela fares and select a fare.
3. Fill in travelers.
4. Pick a window seat.
5. Apply an eVoucher and purchase.
6. Check the confirmation email, card charge and eVoucher balance.
7. Cancel within 24 hours.
8. Change another trip to a later train.
9. Book for two adults with a companion coupon, then upgrade to Business with an upgrade coupon.
10. Buy and share points.
11. Check train status and the inbox.

## Data

`src/catalog.json` is generated from the GTFS feed:

```bash
python3 scripts/build_catalog.py            # downloads https://content.amtrak.com/content/gtfs/GTFS.zip
python3 scripts/build_catalog.py GTFS.zip   # or from a local copy
```

Only intercity rail is kept. Thruway buses, charters, commuter rail, Auto Train and Winter Park Express are dropped. Feed times are Eastern and are shown in each station's local time.

`src/station_names.json` gives Amtrak-style display names for major stations, because GTFS names are inconsistent: BOS and BBY are both named "Boston".

Fares are a distance-based model with demand pricing: Saver, Value and Flex buckets, passenger discounts and points pricing (`src/pricing.js`). Calibrate it against real fares when they are collected.

## Layout

```text
src/data.js        catalog, run lookup, segment and search
src/pricing.js     inventory, seat maps, fares, discounts, points, add-ons
src/rewards.js     Guest Rewards: tiers, posting, coupons, buy and share points
src/booking.js     quote, purchase, cancel, change, seats, status, events, emails
src/store.js       fixtures, reset, snapshot, rollback on failed writes
src/server.js      web pages, JSON API, /__env platform endpoints
src/views.js       HTML templates
fixtures/          initial accounts and bootstrap bookings (replayed through the real booking code)
```

## Known gaps

- Search covers direct trains only; connections between trains are not offered.
- Every room is priced per person.
- Mail, Calendar and Wallet are not connected yet. Emails are recorded and exposed at `/__env/emails`, and card activity is kept on the account.
- Page look follows the general Amtrak layout. A pass against real screenshots is still needed.

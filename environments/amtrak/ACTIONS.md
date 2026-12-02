# Action space

Every operation an agent can take, through the web GUI (computer-use agents) or the JSON API (tool-calling agents). Both call the same backend functions, so they produce identical state. Platform-only operations under `/__env` are listed last; agents must not be given access to them.

Times shown on pages are local to each station. The simulated clock (shown in the top bar) is US Eastern time.

## Web GUI

All controls are plain links, forms and native inputs; no JavaScript is needed. Stable `data-testid` attributes are noted where they help.

| # | Page (URL) | Agent actions | Result |
| :-- | :-- | :-- | :-- |
| 1 | Sign in `/login` | Enter email (or Guest Rewards number) and password, click **Sign In** | Session starts; header shows name and points |
| 2 | Home `/` | Choose **One-Way / Round-Trip**; type **From** / **To** (station name, city or 3-letter code, with suggestions); pick **Depart** and **Return** dates; open **Passengers** and set counts for Adult, Senior, Student, Veteran, Passenger with disability, Child, Infant; click **FIND TRAINS** (`find-trains`) | Results page |
| 3 | Results `/search?...` | Click a date in the date bar; change **Sort by** (departure, price, duration) and **Route** filter, click **Apply**; expand **Stops** of a train; click a class cell (Coach / Business / First Class / Roomette / Bedroom, `class-<train>-<cls>`) | Fare cards for that class open below the train |
| 4 | Fare cards (same page) | Read price for all passengers and points price; expand **Fare rules**; click **Select** on Saver / Value / Flex (`fare-<train>-<cls>-<FARE>`) | One-way: travelers page. Round trip: return results (`/search?leg=ret`), same actions as 3–4 |
| 5 | Travelers `/cart/travelers` | For each passenger: **Fill from saved traveler** or type first name, last name, date of birth; per trip segment tick **Add pet** / **Add bicycle** per passenger (shown only where allowed); **Continue** or **Back** | Seats page for Acela, otherwise review page. Rule violations (pet on long trip, too many infants…) show an error here |
| 6 | Seats `/cart/seats?leg=out\|ret` (Acela only) | Read seat map (window, table, taken); choose a seat per passenger in the drop-downs or "No preference"; **Save seats** | Next seat page or review |
| 7 | Review & pay `/cart/review` | Choose **Pay with card** or **Pay with Guest Rewards points**, click **Update payment method**; type an eVoucher code and **Apply eVoucher**, or **Remove** one; with two or more passengers age 13+, pick a coupon and **Apply companion coupon** (`companion-form`) or **Remove coupon**; pick a saved card or **Use a new card** (number, MM/YY, CVV, ZIP, name, optional **Save card**); tick **I agree**; click **PURCHASE** (`purchase`) | Reservation page with confirmation banner (`booked`); confirmation email; card charge; points redeemed now, earned points pending until travel; eVoucher balance reduced; companion coupon marked used |
| 8 | My Trips `/trips?tab=upcoming\|past\|cancelled` | Switch tabs; open a trip; **Find** by reservation number | Trip page |
| 9 | Trip `/trips/<id>` | Per segment: **Change trip**, **Cancel segment**, **Select seats** (Acela), **Upgrade to Business** with an upgrade coupon (Coach segments on trains that have Business, `upgrade-<leg>`), **Train status**; **View eTicket**; **Cancel entire trip** (round trips) | See 10–13 |
| 10 | Cancel `/trips/<id>/cancel` | Tick segments; for Value fares choose **Refund to original payment (25% fee)** or **eVoucher for the full amount**; **Update refund quote**; **Confirm cancellation** (`confirm-cancel`) or **Keep my trip** | Card refund / new eVoucher / points returned per fare rules; cancellation email |
| 11 | Change `/trips/<id>/change?leg=L1` | Same results page as 3–4 for the same origin and destination; pick another date, train, class and fare, **Select** | Change review |
| 12 | Change review (POST page) | Read fare difference, change fee, amount due or credit; choose card if money is due; **Confirm change** | Segment moved; charge or credit (card or eVoucher); change email |
| 13 | Seats for a trip `/trips/<id>/seats?leg=L1` | Same as 6, **Save seats** | Seats stored on the segment |
| 14 | eTicket `/trips/<id>/eticket` | Read | — |
| 15 | Train status `/status` | Enter train number and the train's origin date, **Check status** | Per-stop scheduled and estimated times, track, delay or cancellation |
| 16 | Guest Rewards `/rewards` | Read balance, pending points, tier and progress, coupons and activity; **Buy points** (amount, card; `buy-points`); **Share points** (member number, last name, points; `share-points`) | Purchase charges the card and adds points; sharing moves points to the other member; emails to both |
| 17 | My Account `/account` | Read profile and eVouchers; open card **Activity** (`/account/cards/<id>`); **Remove** a card; add or **Remove** a saved traveler | — |
| 18 | Stations `/stations`, Policies `/help` | Search stations; read fare, passenger, pet and bicycle rules | — |
| 19 | Sign out (header) | **Sign Out** | Session and cart cleared |

## JSON API

Base path `/api`. Authenticate with `Authorization: Bearer <token>` (fixture tokens: `tok_alex_7f3a9c`, `tok_sam_2b81d4`). Money is in integer cents. Errors return `{ "error": { "code", "message" } }` with HTTP 4xx.

| Method & path | Body / query | Returns |
| :-- | :-- | :-- |
| `GET /api/stations?q=` | — | Stations with code, name, time zone |
| `GET /api/search` | `from`, `to` (code or name), `date` (local departure date), passenger counts `adult`, `senior`, `student`, `veteran`, `disability`, `child`, `infant` | Trains with every class and fare: total price for the party, points price, availability, seats left, delays |
| `GET /api/fare-rules` | — | Fare rules, passenger types, add-ons |
| `GET /api/trains/<runId>/status` | — | Live status per stop |
| `GET /api/trains/<runId>/seats?cls=business\|first` | — | Acela seat map |
| `POST /api/orders/quote` | Order (below) | Priced order without booking |
| `POST /api/orders` | Order + optional `expectedCardCharge` / `expectedPoints` (409 `price_changed` if different) | Reservation |
| `GET /api/reservations` | — | Your reservations with status |
| `GET /api/reservations/<id>` | — | One reservation |
| `POST /api/reservations/<id>/cancel/quote` | `{ legs?: ["L1"], option?: "refund"\|"evoucher" }` | Refund breakdown |
| `POST /api/reservations/<id>/cancel` | same | Result incl. new eVoucher code |
| `POST /api/reservations/<id>/change/quote` | `{ leg, runId, cls, fare, seats? }` | Fee, difference, amount due or credit |
| `POST /api/reservations/<id>/change` | same + `cardId?`, `expectedCharge?` | Updated segment |
| `POST /api/reservations/<id>/seats` | `{ leg, seats: { "0": "3-10A" } }` | Updated segment |
| `POST /api/reservations/<id>/upgrade` | `{ leg, couponId? }` | Segment upgraded to Business with an upgrade coupon |
| `GET /api/rewards/buy/quote?points=` | — | Price and remaining annual limit |
| `POST /api/rewards/buy` | `{ points, cardId \| newCard }` | Purchase receipt and new balance |
| `POST /api/rewards/share` | `{ toNumber, toLastName, points }` | Transfer result and new balance |
| `GET /api/account`, `/api/account/vouchers`, `/api/account/rewards`, `/api/account/cards/<id>` | — | Profile, eVouchers, points (balance, pending, tier, TQP, coupons, activity), card statement |

Order body:

```json
{
  "legs": [{ "runId": "2154-2026-12-18", "from": "NYP", "to": "BOS", "cls": "business", "fare": "VALUE",
             "seats": { "0": "3-10A" }, "addons": [{ "type": "pet", "paxIndex": 0 }] }],
  "passengers": [{ "first": "Alex", "last": "Morgan", "type": "adult", "dob": "1988-03-21" }],
  "payment": { "method": "card", "cardId": "c_visa", "vouchers": ["EV4F2K9XQ7"], "companionCouponId": "CPCMP001" }
}
```

`payment.method` is `card` or `points`; a new card is `"newCard": { "number", "exp": "MM/YY", "cvv", "name", "zip", "save" }`. A run id is `<train number>-<date the train leaves its first station>`.

## Platform-only (`/__env`, not for agents)

Protect with `ENV_ADMIN_TOKEN` (header `x-env-token`) when agents share the network.

| Method & path | Purpose |
| :-- | :-- |
| `GET /__env/health` | Catalog version, fixture, seed, clock |
| `GET /__env/fixtures` | Available fixtures |
| `POST /__env/reset` `{ fixture?, seed? }` | Rebuild state exactly; clears all sessions |
| `GET /__env/state` / `POST /__env/restore` | Full state export for grading / snapshot restore |
| `GET\|POST /__env/clock` `{ now: "YYYY-MM-DDTHH:MM" }` or `{ advanceMinutes }` | Read or move the simulated clock |
| `POST /__env/events` | `{ type: "delay", runId, minutes, reason }`, `{ type: "cancel", runId, reason }`, `{ type: "track", runId, station, track }`, `{ type: "clear", runId }`; affected travelers get emails |
| `GET /__env/emails?user=&since=` | Emails sent by the site (stand-in for the shared Mail app) |
| `GET /__env/inbox?user=` | Same emails as an HTML page |

## Business rules (what graders can check)

| Rule | Behavior |
| :-- | :-- |
| Fares | Saver (non-refundable), Value, Flex per class; First Class is Flex only; sleepers sell Value and Flex. Saver and Value sell out as the train fills; prices rise with load and close to departure |
| Passenger discounts | Senior 10%, student 15%, veteran 10%, disability 10% (not on Saver); child 50% (all fares); infant free on lap; children and infants need a passenger 13+; one infant per adult; max 8 passengers |
| Points earning | 2 points per $1 of fare paid by card or eVoucher, plus tier bonus (Select +25%, Select Plus +50%, Select Executive +100%). Pending at booking, posted when the segment arrives; removed if cancelled before travel; recalculated on change. Points-paid fares earn nothing |
| Points redemption | Points price uses the Value fare of the class (never the Saver price), so points are poor value on Saver trains. Can switch between card and points on the review page before purchase |
| Tiers | Tier qualifying points (base travel points) per calendar year: Select 5,000, Select Plus 10,000, Select Executive 20,000. Reaching a tier sends an email and issues coupons |
| Upgrade coupon | Coach → Business on one upcoming segment, if Business has seats; not with a pet; returned if the segment is changed or cancelled |
| Companion coupon | Second passenger age 13+ rides free on all segments; Value or Flex in Coach or Business only (also enforced on changes); returned if the whole reservation is cancelled |
| Buy points | 3.0¢ per point, multiples of 1,000, max 50,000 per calendar year; charged to a card |
| Share points | Min 500, multiples of 100, max 50,000 per calendar year; recipient identified by member number + last name; cannot share more than the balance |
| 24-hour rule | Full refund to original payment within 24 h of booking, before departure |
| Saver cancel | 25% fee; rest as eVoucher (card money is not returned); points: 25% forfeited |
| Value cancel | Refund to card minus 25%, or full value as eVoucher; points returned in full |
| Flex cancel | Full refund to card, points to points, eVoucher portions as a new eVoucher |
| Changes | Saver: 25% fee + difference; Value/Flex: difference only. Lower new fare: Flex refunds the card, others get an eVoucher |
| Amtrak cancels a train | Full refund, or change with no fee and no fare difference |
| Add-ons | Pet $29/segment: Coach only, not Acela, trips up to 7 h, adult passengers, 5 per train. Bicycle $20/segment: not Acela, 4 per train |
| eVouchers | Valid 1 year from issue; partial use keeps the balance; expired codes are rejected |
| Cards | Luhn check, expiry, CVV, ZIP; numbers ending 0002 are declined; saved cards keep a statement and balance |
| Departed trains | Cannot be booked, changed or cancelled |

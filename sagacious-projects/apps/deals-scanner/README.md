# Deals Scanner

> ⚠️ **Sample / testing POC — personal use only** (footer **v2.4**).
> Data may reset and prices may change — always verify in the
> FirstClub app before buying. Not affiliated with FirstClub.

Scans grocery portals for **genuine** deals. Headline "% off MRP" is often
fake (inflated MRP), so every product's price history is stored and each
deal is judged against what the item *usually* costs.

Runs under the Sagacious Projects gateway at **`/deals-scanner/`**
(https://sagacious-projects.onrender.com/deals-scanner/) and standalone.
**Browsing is public** — anyone can view deals and the deals JSON API.
Logs are **admin-only**: the whole Deals | 🧾 Logs tabs row is hidden
unless signed in as admin (signed-out/non-admin users see no tabs row
at all, just the deals panel; future management tabs join that row),
and `GET /api/logs` enforces it server-side (401 signed out, 403
non-admin).
Google sign-in (same gateway OAuth client/origin as Trading Analyst)
unlocks per-user expected prices, ⭐ tracking and 👎 uninterested items.

## Portals

| Portal | Status |
|---|---|
| FirstClub | ✅ enabled |
| Flipkart, Amazon, BigBasket, Zepto | ⏳ shown disabled ("coming soon") |

Adding a portal = a fetcher that produces ingest rows (below) plus flipping
`enabled` in `PORTALS` in `server.js`.

## Data source & the FirstClub session limitation

FirstClub search (`POST https://prod-ultra.firstclub.tech/api/v5/search-products`)
**requires a logged-in session** — verified 2027-01-01: guest search returns
`401 "Valid session required"`. This POC holds no user credentials (repo rule:
no secrets), so:

- `POST /api/scan` (also auto-run on startup when data is >6h stale, then
  every 6h while awake) tries the public endpoint across ~70 search terms.
  If FirstClub ever opens guest search it will populate automatically;
  today it logs the limitation and keeps existing data.
- Real data arrives via **`POST /api/ingest`** from the Muse scanner, which
  runs locally with the owner's FirstClub session
  (`~/workspace/firstclub/check.py`) and posts its rows here. That keeps
  credentials off the server entirely.

## Price history & real-deal logic

Full data model — flowchart, ER diagram, keys/relations, ingest flow
and the real-tables migration path: **[DATA_MODEL.md](DATA_MODEL.md)**.

State (Neon JSONB row `app_state_deals` on the gateway DB, local
`data/deals.json` otherwise):

- `products`: `fsn -> {fsn, portal, brand, name, qty, cat, mrp, price, off, stock, updatedAt}`
- `history`: `fsn -> [{t, price, off, mrp}]`, appended on each scan/ingest
  when the price changes, or once a day (so stability is visible too);
  capped at 200 points/product.
- `logs`: ring buffer (300) of scan/ingest/API/pref events.
- `users` / `sessions`: Google sign-ins; role is derived from the email
  (`nithin.krishna.t@gmail.com` = `admin`, everyone else `user`).
- `prefs`: `userId -> fsn -> {expectedPrice, notWorth, tracked, uninterested, updatedAt}`
  — each user's own expected price / tracked / uninterested flags, only
  for their account (uninterested is personal: an admin's flag never
  hides items for anyone else).
- `adminDefaults`: `fsn -> {expectedPrice, notWorth, updatedAt}` — when the
  admin sets an expected price it is also shown to everyone else as a
  separate **"Admin suggested: ₹X"** label. It is *not* their expected
  price: it never moves an item into another user's Waiting section or
  out of their Deals list.

Per product, `analyse()` computes from history:

- `expectedPrice` — median historical price ("usually ₹X")
- `historyMin`, `historyMedian`, `historyPoints`
- `thresholdPrice = max(historyMin × 1.05, historyMedian × 0.85)` — buy at
  or below this and it actually makes sense
- `inflatedMrp` — MRP > 1.8 × median price (headline discount is fake)
- `verdict`:
  - `steal` — price ≤ 1.02 × history min **and** ≤ 0.8 × median
  - `inflated` — inflated MRP and price above threshold
  - `good` — price ≤ threshold or ≤ 0.9 × median
  - `ok` — everything else

With no history yet, verdict falls back to discount (≥50% = `good`) and
threshold/expected are `null` until points accumulate.

## Expected prices, tracking & uninterested (login)

Some items are not worth it even at a deep "% off", so a signed-in user
can persist their own **expected price** per item (✏️, opens a themed
modal — amber "🎯 Your expected price" tag, product, now/usually/lowest
prices, ₹ input prefilled with their own price or, failing that, the
admin suggestion as a starting point, quick **-5% / -10% / -20%** chips
off the current price plus a **🚫 Not worth** chip, Cancel/Save, a Clear
link when a value is set, Esc/backdrop to close, focus trapped in the
dialog and returned to the ✏️ button; for the admin the tag/note read
"👑 Admin suggested price" and explain it is shown to others without
moving items into their Waiting section). Minimum is ₹1:
entering **0** means "not worth it" and is stored as `expectedPrice: 1`
with `notWorth: true` (shown as 🚫); values between 0 and ₹1, blank and
negative values are rejected inline in the modal. Clearing removes it.
Each row shows the user's own expected price and the difference vs
current price (₹ and %, green when current ≤ expected). If the user
has not set one but the admin has, the row instead shows a separate
purple **"Admin suggested: ₹X"** line (difference vs the suggestion);
that label alone never hides the item or puts it in Waiting. ★ toggles
tracking (grey = untracked, gold = tracked); tracked items get a
**⭐ Tracked** section on top and a "Tracked only" filter. 👎 marks an
item **uninterested**: it is hidden from the deals, steal-deals and
tracked lists for that user only, until they tick **"Show
uninterested"** to view it (dimmed, 👎 highlighted) and undo. Pref
changes are logged (admin Logs tab + `/api/logs`).

**At your price:** for a signed-in user, an item at/below **their own**
expected price (never the admin suggestion, not not-worth) is shown
first, in a green **✅ At your price** section above Tracked/Waiting/
Steals — the action item, so it is **not collapsible**. Sorted biggest
saving % vs expected first; a newly-met item gets a gentle green
pulse/glow + 🎉 bounce once (disabled under `prefers-reduced-motion`,
not replayed on filter re-renders). At-price items are excluded from
the **Steal-deals** section to avoid duplication, but stay in the main
Deals list (decision: steals-only exclusion).

**Waiting for your price:** for a signed-in user, an item whose current
price is still above **their own** expected price (never the admin
suggestion, not not-worth) is excluded from the main Deals and
Steal-deals lists and
shown instead in a **🎯 Waiting for your price** section (below Tracked),
sorted closest-to-target % first, with the expected/diff line and a
progress bar. Once the price drops to/below the expected price it moves
into **✅ At your price**. Signed-out browsing is unchanged; the Tracked
section still shows tracked items even while waiting.

## JSON API (for the AI assistant)

All responses are structured JSON so an assistant can filter per-user
(snacks only, exclude categories already stocked, budget caps, …) without
scraping the UI. Base path is `/deals-scanner` on the gateway, empty standalone.

| Endpoint | Description |
|---|---|
| `GET /api/config` | `{googleClientId}` for sign-in |
| `GET /api/me` | Signed-in user `{id,name,email,role}` or `null` |
| `POST /api/auth/google` | `{credential}` Google ID token → session cookie (`deals_session`, path-scoped) |
| `POST /api/auth/logout` | Clear session |
| `GET /api/prefs` | Login required: `{user, prefs, adminDefaults}` |
| `PUT /api/prefs` | Login required: `{fsn, expectedPrice?, tracked?, uninterested?}` (0 = not worth → ₹1; `null` clears) or bulk `{prefs:{fsn:{...}}}` |
| `GET /api/portals` | Portals + enabled flags, product count, last scan |
| `GET /api/deals?portal=firstclub&category=&minOff=&verdict=&q=&page=1&limit=100&sort=relevance\|saving\|discount\|price_asc\|price_desc\|closest&tracked=1&showUninterested=1&waiting=1&includeWaiting=1&atPrice=1&excludeAtPrice=1` | Paginated deals (100/page max: `limit` default/max 100, `page` default 1, clamped to range; response carries `count`/`total`, `page`, `pages`, `limit`, `returned`) with verdict/threshold/history stats + category list; the viewer's uninterested items are excluded unless `showUninterested=1`; for a signed-in viewer, waiting-for-price items (above the viewer's **own** expected price, not not-worth; admin-suggested-only items stay in Deals) are excluded unless `waiting=1` (only those, closest-to-target % first) or `includeWaiting=1`; `atPrice=1` returns only items at/below the viewer's own expected price (not not-worth, biggest saving % first), and `excludeAtPrice=1` drops those from a list (used by the Steal-deals section; they remain in the main Deals list); each deal also carries `userExpectedPrice` (**own only**, `null` if the viewer set none), `adminSuggestedPrice` + `adminNotWorth` (the admin's separate label, included even when signed out), `expectedSource` (`own`/`admin`/`null` — which one the row headlines), `notWorth` (own only), `tracked`, `uninterested`, `diffFromExpected`, `diffFromExpectedPct`, `atOrBelowExpected` (all three own-only, `null` without an own expected price) |
| `GET /api/products/:fsn` | One product (analysed, with prefs fields) + full price history |
| `GET /api/alerts` | Signed-in: own price alerts (newest first) + `unseen` count. Created on ingest: `at_price` when price crosses to ≤ own expected, else `price_drop` for tracked items. In-app 🔔 bell + daily 17:30 IST email digest (see below) |
| `POST /api/alerts/seen` | Signed-in: mark own alerts seen (`{ids:[...]}` or all) |
| `POST /api/alerts/test-email` | **Admin only**: send a test email to the admin via Gmail API (503 if Gmail env unset) |
| `GET /api/export` | **Admin only**: download whole state JSON backup (session tokens excluded). Button in admin Logs tab |
| `GET /api/logs?limit=` | **Admin only** (401 signed out, 403 non-admin): recent logs |
| `POST /api/scan` | Trigger a FirstClub scan now |
| `POST /api/ingest` | `{rows:[{fsn,brand,name,qty,cat,mrp,price,off?,stock?}], portal?, source?, at?}` — appends history; **requires `x-ingest-token` header when `INGEST_TOKEN` env is set (401 otherwise)**; if unset, ingest is open and a warning is logged — set the env on the gateway and send the header from the scanner |

Example: `GET /deals-scanner/api/deals?category=Munchies%20%26%20Snacks&minOff=50&verdict=steal`

Logs are shown in the UI only to the admin, in a separate **🧾 Logs**
tab next to the Deals tab (with a Refresh button); the entire tabs
row is hidden for everyone else (deals panel is their only view) and
the API enforces the same rule server-side.

## UI

Sign-in/out + role badge in the header, **Deals | 🧾 Logs tabs row
shown only to the admin** (hidden entirely for signed-out/non-admin
users, who just see the deals panel), portal selector (disabled portals
greyed out), filter bar as a grid (search 2fr + category + discount
bands 30/50/60/70%+), verdict **chips** (All verdicts / 🔥 Steal /
👍 Good / OK / ⚠️ Inflated, single-select, same `verdict` API param,
resets to page 1), ⭐ Tracked-only and 👎 Show-uninterested checkbox
pills below, in a **sticky filter+pager bar** (controls + top pager stick
to the top on scroll and compact when stuck — shorter search/selects,
verdict chips in one scrollable row, checkbox pills hidden until back at
the top, smaller pager; same inputs, no duplicates; the outer bar height
is locked while stuck so compacting never changes document flow height —
v1.4 scroll-jump fix: previously scrolling after typing a search jumped
back to the top via sentinel re-triggering + scroll anchoring to the
focused search input; re-renders also preserve scroll position, stale
search responses are ignored, and Enter blurs the search box; v2.1:
the stuck bar **hides on scroll-down and reappears on scroll-up**
(transform-only slide of the inner bar, outer height stays locked so
nothing shifts; never hides while focus is inside it or near the top),
section headings carry a dynamic `scroll-margin-top` matching the bar
height, and page changes smooth-scroll to the top of the Deals list
just below the visible bar instead of landing mid-screen),
**✅ At your price** green section first (signed-in, own expected met,
not collapsible, gentle pulse/glow + 🎉 bounce once for newly-met
items, reduced-motion safe; excluded from Steal deals, kept in Deals),
**⭐ Tracked** section (signed-in, hidden entirely when empty),
**🎯 Waiting for your price** section (signed-in, items above the
user's **own** expected price only — admin-suggested items stay in
Deals with a purple "Admin suggested" label — collapsible and collapsed
by default, in a distinct light-amber rounded box whose summary row
carries a **"Collapsed ▸" / "Expanded ▾"** pill on the right (chevron
rotates on open, hover darkens box + pill) so the state is obvious;
open state remembered across re-renders), **🔥 Steal deals** section
(own small query, top 20; collapsible like Waiting in a distinct
light-orange rounded box with the same Collapsed/Expanded pill, but
**expanded by default**; open state remembered across re-renders), deals **paginated 100/page** with compact
Prev/Next + page-number pager after the header/filters and below the list (resets to
page 1 on any filter/search/portal change, scrolls to the top of the
deals list on page change),
product rows (alternating very light grey background + clear border,
hover slightly darker, so consecutive rows are easy to tell apart in
every section; brand prefix deduped from the product name so it shows
once) with price/MRP/% off, verdict badge, "buy ≤ threshold" rounded to
the nearest rupee,
usual/lowest prices, your expected price + difference (or the separate purple "Admin suggested" label), ★ track (grey/gold),
👎 uninterested and ✏️ expected-price buttons. The top pager sits right
after the header/filter area (before At-your-price/Tracked/Waiting/Steals/Deals), with
a second pager below the list.
Signed-out ★/👎/✏️ opens a **sign-in modal in place** (v2.2, bottom
sheet on mobile, action-specific text, highlighted Google button,
Esc/backdrop/Not-now to close, focus returned to the tapped button) —
it never scrolls to the header, so scroll position is preserved.
Minimal theme matching the other POCs; footer shows version and links
**About** (`about.html`) and **Contact** (`contact.html`,
sagacious.projects@gmail.com) — separate static views like the other
POCs, carrying the same disclaimer (sample/testing, personal use
only, data may reset, prices may change, verify in the FirstClub app,
not affiliated with FirstClub), which also appears in the top banner
and footer on every page.

**No CSS framework, on purpose:** the repo standard is zero-dependency
plain HTML/CSS/JS (no build step, free Render deploys), so responsive
alignment is hand-rolled CSS instead of Bootstrap/Tailwind: the filter
bar is a `2fr 1fr 1fr` grid (search/category/discount, one 44px height)
with verdict chips and checkbox pills in wrapping flex rows below,
checkbox sizing is scoped to `input[type="checkbox"]` (a blanket
`.controls input` rule previously stretched checkboxes and misaligned
their labels), and under 640px the grid becomes two columns with search
full-width while chips/pills wrap evenly. Revisit a framework only if several POCs need shared
components — then vendor it locally rather than adding a CDN/build.

## Env

| Var | Purpose |
|---|---|
| `DATABASE_URL` | Neon Postgres (gateway service env; unset = local JSON) |
| `GOOGLE_CLIENT_ID` | Gateway OAuth Web client ID (shared env; unset = sign-in disabled) |
| `DEALS_STATE_TABLE` | Override state table (default `app_state_deals`) |
| `INGEST_TOKEN` | Shared secret for `POST /api/ingest` (header `x-ingest-token`); unset = open + warning log. Parent to set on gateway + scanner |
| `GMAIL_CLIENT_ID` / `GMAIL_CLIENT_SECRET` / `GMAIL_REFRESH_TOKEN` | Gmail API send (OAuth for sagacious.projects@gmail.com, `gmail.send` scope; same values as Collecting Forms service, secret, Render env only). Unset = no email; alerts stay un-emailed and go out once set |
| `PORT` | Listen port (standalone) |

No new Render service, OAuth client or database: mounted in
`sagacious-projects/server.js` (`MOUNTS`) per the gateway contract
(`handle(req,res,basePath)` + `init()`, prefix-aware frontend, distinct
state table). Bump gateway + this footer on deploy and verify live.

## Roadmap

- Scheduled Muse ingest (e.g. daily) so history builds without manual runs
- Flipkart/Amazon/BigBasket/Zepto fetchers when a free, credential-free
  source exists
- Alerts ("tell me when a tracked item drops to/below my expected price")
- Price-history sparkline per product in the UI
- Prune history/state size if the catalog grows (whole-state JSONB)


## v1.9 additions

- **Price alerts** (in-app 🔔 bell + panel, unseen count, mark seen):
  created during ingest per user — `at_price` on crossing to/below the
  user's own expected price, otherwise `price_drop` for tracked items.
  No email: Gmail env exists only on the Collecting Forms service, not
  the gateway.
- **Sparkline**: each deal carries `spark` (last ≤20 history prices);
  UI renders a small inline SVG (green if down, red if up).
- **Sort dropdown**: relevance (default), biggest saving vs expected,
  discount %, price low→high / high→low, closest to expected
  (`sort=` API param; `off`/`verdict` kept as legacy values).
- **INGEST_TOKEN enforced** when set (timing-safe compare, 401);
  warning logged while unset.
- **Admin export**: `GET /api/export` JSON backup download (no sessions).
- **Category emoji icons**, **dark-mode toggle** (🌙/☀️, persisted in
  `localStorage` `deals-theme`), **keyboard**: `/` focuses search,
  `Esc` clears it.

## v2.0 additions

- **Daily email digest 17:30 IST** (after the 17:00 scan): scheduler
  checks every minute (and on wake — Render free sleeps when idle, so a
  digest missed at 17:30 catches up later the same IST day; a fully
  missed day's alerts ride the next day's digest). Per user, one email
  from sagacious.projects@gmail.com summarising unseen, not-yet-emailed
  alerts — ✅ at-price first, then 📉 tracked price drops.
  `emailedAt` is stamped only after a successful Gmail send, so
  failures retry (15-min throttle) and successes never duplicate;
  `lastDigestDateIST` prevents a second run the same day. No Gmail env
  = no email, alerts remain un-emailed. Failures are logged.
- **Admin test email**: `POST /api/alerts/test-email` (admin only)
  sends a test message to the admin to verify Gmail env on the gateway.

## v2.1 additions

- **Sticky bar hide/show**: stuck filter+pager bar slides away on
  scroll-down and back on scroll-up (transform-only, no layout shift;
  suppressed near the top, while focus is inside the bar, and during
  page-change scrolling).
- **Page-change scroll**: lands at the top of the Deals list just
  below the visible sticky bar; headings use a dynamic
  `--sticky-offset` scroll-margin so they are never covered.
- **Steal deals collapsible**: light-orange rounded box with
  Collapsed/Expanded pill, expanded by default, state remembered
  across re-renders (Waiting remains collapsed by default).

## v2.2 additions

- **Signed-out sign-in modal**: tapping ★ track, 👎 uninterested or
  ✏️ expected-price while signed out used to toast briefly and
  smooth-scroll to the header — on mobile the text flashed by and was
  gone before the sign-in button arrived. Now an action-specific
  sign-in modal opens where the user already is (bottom sheet on
  mobile, safe-area aware), with a highlighted Google button rendered
  fresh inside it (moving the header button's iframe would reload it;
  the plain fallback button is moved in when GSI hasn't rendered and
  returned to the header on close). No scrolling at all: scroll
  position is preserved, focus goes to the modal and returns to the
  tapped button with `preventScroll`. Esc, backdrop tap or "Not now"
  closes it; successful sign-in closes it automatically. Toasts also
  got a longer default duration, a cleared prior timer, and
  safe-area-aware bottom positioning above modals.

## v2.3 additions

- **Animated dark/bright toggle**: the 🌙/☀️ icon rotates and scales
  on toggle (glyph swaps mid-flip), gently spins/pulses once on page
  load/refresh, and page background/colours cross-fade smoothly
  (transitions scoped to a `.theme-animating` class held only during
  the toggle, so first paint and other animations are unaffected).
  `aria-pressed` + title track the mode. Fully disabled under
  `prefers-reduced-motion` (instant swap).

## v2.4 additions

- **About & Contact pages**: footer-linked separate static views
  (`about.html` — what the app does, how verdicts/expected prices work;
  `contact.html` — sagacious.projects@gmail.com, what to include, and
  a note that this is not a FirstClub support channel). Both honour
  the persisted dark/bright theme.
- **Disclaimer strengthened**: top banner, footer and an About/Contact
  disclaimer box now state clearly — sample/testing project, personal
  use only, data may reset, prices may change, verify in the FirstClub
  app before buying, not affiliated with FirstClub.

# Deals Scanner

> ⚠️ **Testing / draft POC** (footer **v0.1**). Data may reset; prices
> change — always verify in the portal's app before buying.

Scans grocery portals for **genuine** deals. Headline "% off MRP" is often
fake (inflated MRP), so every product's price history is stored and each
deal is judged against what the item *usually* costs.

Runs under the Sagacious Projects gateway at **`/deals-scanner/`**
(https://sagacious-projects.onrender.com/deals-scanner/) and standalone.
**No user login** — anyone can view deals, logs and the JSON API.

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

State (Neon JSONB row `app_state_deals` on the gateway DB, local
`data/deals.json` otherwise):

- `products`: `fsn -> {fsn, portal, brand, name, qty, cat, mrp, price, off, stock, updatedAt}`
- `history`: `fsn -> [{t, price, off, mrp}]`, appended on each scan/ingest
  when the price changes, or once a day (so stability is visible too);
  capped at 200 points/product.
- `logs`: ring buffer (300) of scan/ingest/API events.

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

## JSON API (for the AI assistant)

All responses are structured JSON so an assistant can filter per-user
(snacks only, exclude categories already stocked, budget caps, …) without
scraping the UI. Base path is `/deals-scanner` on the gateway, empty standalone.

| Endpoint | Description |
|---|---|
| `GET /api/portals` | Portals + enabled flags, product count, last scan |
| `GET /api/deals?portal=firstclub&category=&minOff=&verdict=&q=&limit=&sort=off\|verdict` | Deals with verdict/threshold/expected/history stats + category list |
| `GET /api/products/:fsn` | One product (analysed) + full price history |
| `GET /api/logs?limit=` | Recent logs, newest first |
| `POST /api/scan` | Trigger a FirstClub scan now |
| `POST /api/ingest` | `{rows:[{fsn,brand,name,qty,cat,mrp,price,off?,stock?}], portal?, source?, at?}` — appends history; optional `x-ingest-token` if `INGEST_TOKEN` set |

Example: `GET /deals-scanner/api/deals?category=Munchies%20%26%20Snacks&minOff=50&verdict=steal`

Logs are also shown in the UI (bottom panel) — no server login needed to
see what scans/ingests did.

## UI

Portal selector (disabled portals greyed out), search, category filter,
discount bands (30/50/60/70%+), verdict filter, **🔥 Steal deals** section,
product rows with price/MRP/% off, verdict badge, "buy ≤ threshold",
usual/lowest prices, and the logs panel. Minimal theme matching the other
POCs; footer shows version.

## Env

| Var | Purpose |
|---|---|
| `DATABASE_URL` | Neon Postgres (gateway service env; unset = local JSON) |
| `DEALS_STATE_TABLE` | Override state table (default `app_state_deals`) |
| `INGEST_TOKEN` | Optional shared secret for `POST /api/ingest` |
| `PORT` | Listen port (standalone) |

No new Render service, OAuth client or database: mounted in
`sagacious-projects/server.js` (`MOUNTS`) per the gateway contract
(`handle(req,res,basePath)` + `init()`, prefix-aware frontend, distinct
state table). Bump gateway + this footer on deploy and verify live.

## Roadmap

- Scheduled Muse ingest (e.g. daily) so history builds without manual runs
- Flipkart/Amazon/BigBasket/Zepto fetchers when a free, credential-free
  source exists
- Per-user watchlists/alerts ("tell me when X drops below threshold")
- Price-history sparkline per product in the UI
- Prune history/state size if the catalog grows (whole-state JSONB)

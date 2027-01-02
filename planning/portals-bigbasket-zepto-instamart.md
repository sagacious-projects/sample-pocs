# Portal expansion plan: BigBasket, Zepto, Instamart

Research date: 2027-01-02. Plan only — no code, no logins, no credentials.
Context: Deals Scanner today = FirstClub only, ingest model (local Muse
scanner with user's session → `POST /api/ingest` chunks → Neon
`app_state_deals`). Free tiers only; no paid APIs/proxies without explicit
approval. Note: user said 2026-12-30 BigBasket no longer serves their
community — verify serviceability before investing there.

## Headline finding

Zepto and Swiggy Instamart now publish **official MCP servers** for
shopping as one signed-in customer. BigBasket has no public API/MCP found,
and its terms explicitly restrict scraping/price collection. None of the
three offers a bulk catalogue/price-history API — all routes are
search-per-query, which changes the scan strategy vs FirstClub's full
catalogue sweep (~5,200 products).

## Comparison

| | BigBasket | Zepto | Instamart (Swiggy) |
|---|---|---|---|
| Official route | None found (seller portal only) | MCP `mcp.zepto.co.in/mcp`, docs github.com/zeptonow/mcp | Builders Club MCP `mcp.swiggy.com/im`, docs mcp.swiggy.com |
| Auth | Web guest browsing by pincode; account OTP for member prices | OAuth, Indian mobile + OTP, one customer | OAuth; localhost build free, production by invite/application; guest lat/lng search documented |
| Location | Pincode / lat-lng → store | Signed-in customer's saved address | `addressId` (signed-in) or guest latitude/longitude |
| Access pattern | Category/search pages (JS-rendered; Playwright in public guides) | `search` per query, live price/availability | `search_products` per query + `offset` paging |
| Fields (reported) | brand, name, qty, price, mrp, discount, category, stock, rating, barcode (some) | name, brand, packSize, category, price, mrp, discount, stock; variantId (UUID) per pack | displayName, brand, variations[]: spinId/skuId/productId, mrp, offerPrice, unitLevelPrice, inStock/isInStockAndAvailable, isPromoted |
| Rate limits | Unpublished; bot protection expected | Unpublished in README | Unpublished officially; gateway 429 + Retry-After; third-party CLI claims 70/min/user/server (unverified) |
| ToS risk | **High**: general terms cl. 10.9/14.2 bar page-scrape/robots and collection/use of listings/prices without express written consent | Medium: official MCP, but intended for end-user shopping, not bulk catalogue export/price history; orders are real | Medium: official, but docs/reviews say credentials can be revoked for scraping/bulk export; data for user's immediate task |
| Unofficial options | Many GitHub scrapers (requests/BS4, Playwright); paid scraper APIs (DataBlue, RetailQuery, Oxylabs-based projects) | Puppeteer/Playwright scrapers; zepto-scraper PyPI (needs paid Scrape.do token, AWS WAF, 32 cards/subcategory, search needs signed header); paid APIs | swiggy-cli (unofficial, uses official MCP); paid scraper APIs (~₹95/1k products quoted by one vendor) |
| Free feasibility | Guest page fetch technically free, legally grey; paid APIs break free rule | MCP free for customer; volume limits unknown | MCP free on localhost; production invite unknown timeline |
| Membership price nuance | BB Star member prices may differ | Zepto Pass / account offers may differ | Swiggy One / coupon prices may differ; docs warn prices vary with coupons/variants/stock |

Sources: zeptonow/mcp README; Swiggy Builders Club search_products docs;
apiforagents.dev Blinkit/Zepto/Instamart API guide (read 2026-12-16);
BigBasket terms summaries + business terms; ScrapeHero BigBasket guide;
zepto-scraper PyPI page; vendor pages (DataBlue/ScrapeGuys/RetailQuery) —
vendor claims unverified, treat as indicative only.

## Recommended order

1. **Instamart first** — official MCP, documented schema, guest lat/lng
   search, variant-level ids/prices. Blocker to check: whether localhost/
   personal use suffices or production invite is needed for our scanner.
2. **Zepto second** — official MCP, simple OTP OAuth; schema unpublished,
   so a spike must capture real response fields. Real-order risk: scanner
   must be read-only, never call cart/checkout tools.
3. **BigBasket last / maybe skip** — no official route, explicit anti-
   scraping terms, and reportedly not serving the user's community.
   Only revisit with written consent, a paid API decision, or confirmed
   serviceability + user accepting ToS risk for personal use.

## Ingest-model fit

Fits well, with one strategy change:

- Keep: local scanner (user's own session/OAuth, credentials never on
  Render) → normalised rows → `POST /api/ingest {portal, rows}` in chunks
  with `INGEST_TOKEN` → history/alerts/UI unchanged.
- Change: no full-catalogue sweep. Per portal, scan = curated query set
  (categories/brands/usuals, e.g. 50–150 queries) + paging, dedupe by
  variant id. Expect hundreds–low-thousands of products, not 5k, and
  history only for queried items. Rotate query sets across the 3 daily
  runs to widen coverage without bursting rate limits.
- Scanner must hard-stop on 429/Retry-After, session expiry (ask user to
  re-auth/OTP), and never place orders or touch carts.
- Record `storeId`/address context per scan: prices are dark-store
  specific; a store change can fake a price move. Store `scanMeta
  {portal, storeKey, pincodeArea, at}` with each ingest (no exact address).

## Data-model changes (before second portal goes live)

Today keys are bare `fsn` (see deals-scanner DATA_MODEL.md) — collisions
guaranteed across portals. Required:

- Composite key everywhere: `portal:productId` (variant-level id:
  Instamart spinId, Zepto variantId, BigBasket product id) for
  `products`, `history`, `prefs[userId]`, `adminDefaults`, alerts.
  Migration: prefix existing FirstClub keys `firstclub:<fsn>`, keep a
  one-time migration + export backup first (admin export exists v1.9).
- Product row gains: `portal`, `externalId`, `url` (product link where
  available — Zepto/Instamart have real URLs, unlike FirstClub),
  `storeKey`, `unitPrice` optional.
- Category mapping table per portal → our categories (icons/filters).
- Cross-portal matching (same product, different portals) is a later
  phase: normalised brand+name+qty match, confidence flag; do not merge
  histories until matching is trusted.
- UI: enable portal chips (already stubbed), per-portal last-scan time,
  deal rows show portal badge; At-your-price/Waiting stay per item.

## Effort / risk

| Phase | Effort | Risk |
|---|---|---|
| Key migration `portal:id` + tests | ~half day | Medium (touch prefs/history) — backup + migration test |
| Instamart spike (OAuth, 10 queries, field capture) | ~half day | Production-invite requirement unknown |
| Instamart scanner + ingest + UI enable | 1–2 days | Rate limits, token expiry (~5 days per CLI claim) |
| Zepto spike + scanner | 1–2 days | Unpublished schema, real-order tools must stay unused |
| BigBasket | Unknown | ToS + serviceability; paid API breaks free rule |

## Open questions for user

1. Do you have active Zepto and Swiggy accounts on your mobile, and are
   you OK signing in via OAuth/OTP for the scanner (like FirstClub)?
2. Confirm delivery pincode/area to scan for (500075?) and that Zepto/
   Instamart serve it; BigBasket reportedly does not — skip it?
3. Memberships that change prices: Swiggy One, Zepto Pass, BB Star?
   Scan with member prices or guest prices?
4. Scope: curated usuals/categories only, or attempt broad catalogue?
   (Broad = more queries, rate-limit/ToS exposure.)
5. Cross-portal comparison view wanted now, or per-portal deals first?
6. Any paid scraper API ever acceptable, or strictly free/official only?

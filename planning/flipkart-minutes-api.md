# Flipkart Minutes guest API inspection

Research date: 2027-01-02. Read-only, low-volume guest probes only
(~15 requests total, no login, no cart/checkout, no personal account).
No secrets/tokens recorded here — guest session cookies exist but are
deliberately not copied into this doc.

Context: Deals Scanner today = FirstClub only, ingest model (local
scanner → `POST /api/ingest` chunks → Neon `app_state_deals`). Question:
can Flipkart Minutes be scanned the same way, guest-only, for pincode
500089 (Manikonda; 500075 centroid was not serviceable in browser test
earlier today, 500089 gave ~12 min delivery)?

## Headline finding

**Not ingest-ready via plain curl yet.** The internal JSON API the web
app uses (`rome.api.flipkart.com/api/4/page/fetch`) is reachable as a
guest and the request shape is known, and a location endpoint exists
and resolves 500089 — but hyperlocal search/store fetches still return
a redirect to the "hyperlocal preview page" (location-not-set flow)
instead of product slots. Something the browser's address-selection
flow sets (likely a hyperlocal shop/store context) is missing from
curl requests. Browser guest browsing itself works fully (search,
prices, cart; login only at Place Order — verified earlier today), so
the data is guest-visible; the missing piece is replicating the
location state outside a browser.

## What was verified live (guest, curl)

### 1. Store page HTML is a shell

`GET https://www.flipkart.com/flipkart-minutes-store?marketplace=HYPERLOCAL`
→ 200, ~465 KB HTML, title "Flipkart Minutes | Everything in Minutes".
No products, prices, pincode, `__INITIAL_STATE__`, `pageDataV4` or
`multiWidgetState` in the HTML (unlike regular Flipkart search pages,
which reportedly embed `window.__INITIAL_STATE__`). It dns-prefetches
`1.rome.api.flipkart.com` / `2.rome.api.flipkart.com` and loads JS
bundles from `static-assets-web.flixcart.com` (app.js, StorePageTS.js,
MultiWidgetpage.js, …). Response sets guest cookies: `T`, `SN`, `at`,
`K-ACTION`, `ud` (names only; `at` is a guest JWT, `SESSION.isLoggedIn:
false`, `accountId: null` in API responses).

### 2. Page-fetch API (the app's data API)

```
POST https://{1|2}.rome.api.flipkart.com/api/4/page/fetch?cacheFirst=false
Content-Type: application/json
X-User-Agent: <browser UA> FKUA/website/42/website/Desktop
flipkart_secure: true
Origin/Referer: https://www.flipkart.com/…
Cookie: <guest cookies from step 1>

{"pageUri": "/search?q=Milkybar&marketplace=HYPERLOCAL",
 "pageContext": {"fetchSeoData": true, "networkSpeed": 10000, "pageNumber": 1},
 "locationContext": {"pincode": 500089, "changed": false}}
```

This shape matches a public 2025 gist of a Minutes page-fetch curl
(pageUri `/flipkart-minutes-store?marketplace=HYPERLOCAL…`,
`locationContext: {"pincode": 560103, "changed": false}`) and public
write-ups of the same endpoint for regular Flipkart.

- **DC routing:** wrong host → HTTP 406
  `{"ERROR_MESSAGE":"DC Change","RESPONSE":{"id":"2","dc":"HYD"}}`.
  Retry on host `id` (1 = CH, 2 = HYD in probes). Which DC a guest
  session lands on varied between sessions, so a client must implement
  this switch, not hard-code a host.
- **Hyperlocal result (the blocker):** HTTP 200, `STATUS_CODE: 200`,
  but `RESPONSE.slots: []` and
  `RESPONSE.pageMeta.redirectionObject.url =
  https://www.flipkart.com/hyperlocal-preview-page?marketplace=HYPERLOCAL&originalUrl=…`
  with `loginType: "LOGIN_NOT_REQUIRED"`. Same for the store pageUri
  and for mobile UA (`FKUA/msite/0.0.3/msite/Mobile`). So: not a login
  wall — a location/store-context wall.
- **Regular marketplace comparison:** same call with
  `marketplace=FLIPKART` returned real slots (6 slots, incl. a
  `FILTERS` widget with category store tree, e.g. Chocolates
  `sid=eat,0pt`), `pageData.pageTitle: "Search Browse Page Desktop"`,
  `pageContext.hlServiceabilityStatus` present. Product widgets were
  not in the first fold returned (pagination/lazy fold), so product
  field shape below is from public sources + JS bundle, not captured
  live for Minutes.

### 3. Location endpoint

Found in the StorePageTS.js bundle:
`POST /api/4/location/update` (apiVersion "4", secure request), with
three body variants in code: `{pincode}`, `{geoLocation:{latitude,
longitude}}`, and an address object from reverse-geocoding
(`addressLine1/city/state/pincode`, exact envelope not recovered).

Verified live:

```
POST https://2.rome.api.flipkart.com/api/4/location/update
{"geoLocation": {"latitude": 17.402, "longitude": 78.385}}   # Manikonda approx
→ 200 {"RESPONSE": {"currentPincode": "500089"}, "SESSION": {"isLoggedIn": false, …}}
```

But a following hyperlocal search fetch in the same session still
redirected to the preview page. An address-object guess
(`addressLine1/city/state/pincode/geoLocation` combined) → HTTP 400
`{"ERROR_MESSAGE":"Invalid input received."}`. So pincode resolution
works; it does not by itself unlock hyperlocal catalogue fetches.

### 4. Category URL pattern (from public vendor docs)

Minutes categories are `hloc/…` ids, e.g.
`https://www.flipkart.com/hyperlocal/Fruits/pr?marketplace=HYPERLOCAL&sid=hloc%2Fis2k`.
Paid third-party APIs (upscrape, quickcommerceapi, dat.ai) sell
Minutes search/category data keyed by lat/lng + pincode and state
there is **no official public Flipkart Minutes API**; they break the
free-tier rule and are not recommended, but their existence confirms
guest data is reachable with the right location state. Flipkart's
official programmes are the Affiliate API (publishers; product/search/
offers, reportedly 20 calls/sec cap) and Marketplace Seller APIs —
neither covers Minutes hyperlocal catalogue.

## Product fields (expected shape, not yet captured for Minutes)

From public Flipkart page-fetch/INITIAL_STATE write-ups and identifiers
in the Minutes JS bundle (`priceDetails`, `hlStoreInfo.productStoreSla`,
`xtraSaver`, `sellerId`, `hyperlocalShopIds`):

- Products arrive as `RESPONSE.slots[]` → `slotType: "WIDGET"`,
  `widget.type: "PRODUCT_SUMMARY"`, `widget.data.products[]`.
- Per product: `productInfo.value.id` = pid (16-char, e.g.
  `ACCH7KPDFXMWQ6XN` style), `titles.title` / `titles.superTitle`
  (brand) / `titles.subtitle` (variant/pack size — unit likely parsed
  from here, e.g. "21 g"), `pricing.prices[]` of `{value, strikeOff}`
  (selling price = `strikeOff:false`, MRP = `strikeOff:true`, integer
  INR), `pricing.totalDiscount` (%), `pricing.discountAmount` (₹).
  Variant widgets use `pricing.finalPrice.value` / `pricing.mrp.value`
  and `swatchValue.value` for quantity.
- Minutes-specific extras to expect: store SLA (`hlStoreInfo`), locked
  XtraSaver price (seen in browser: Dairy Milk Maha Pack ₹49 with
  locked ₹47 XtraSaver), shop id. Browser-verified guest prices today:
  Milkybar 21 g ₹20, Milkybar Choo 80 g ₹38 (MRP ₹50), Dairy Milk
  20.2 g ₹19 (MRP ₹20), Amul Milk Chocolate 35 g ₹45.

Mapping to Deals Scanner ingest would be straightforward **once
captured**: `portal:externalId` = `flipkart-minutes:<pid>` (composite
key migration already noted as required before a second portal),
name/brand, pack size → unit, price, mrp, category `hloc/…`, store/
pincode 500089 as storeKey. Search-per-query or category-per-`sid`
sweeps, not a 5k full-catalogue sweep like FirstClub.

## Feasibility for Deals Scanner

| Route | Verdict |
|---|---|
| Plain curl guest scan | **Blocked today** at hyperlocal preview redirect; missing location/shop state not identified in this probe |
| Browser guest session (Muse scanner, like FirstClub ingest) | **Feasible**: guest browsing/search/prices verified; scanner would set location 500089 in browser, then read page/fetch responses (network capture) or DOM, POST to ingest. No personal account, no OTP. Heavier/slower than FirstClub API, search/category-scoped |
| Reverse-engineer remaining state | Possible next step: capture one browser network trace of address selection → first successful hyperlocal page/fetch, diff headers/cookies/body vs curl attempts (shopId? `vd` cookie? localStorage-derived pageContext?). One focused session, read-only |
| Official Affiliate API | Wrong catalogue (regular Flipkart, not Minutes); approval unknown |
| Paid scraper APIs | Break free-tier rule; skip |

Recommended: if Minutes is wanted, do the one browser network-capture
diff first — if the missing state is a cookie/header a curl client can
replay guest-only, it becomes a FirstClub-style scanner; if it needs
continuous browser state, scope it to a curated search/category list
via the browser scanner at low frequency (e.g. alongside the
08:00/12:00/17:00 FirstClub scans), never checkout/cart writes.

## Rate / ToS risks

- Flipkart Terms of Use prohibit "deep-link", "page-scrape", "robot",
  "spider" or similar automated access/copying of the platform, bar
  obtaining data through means not purposely made available, and
  reserve the right to bar such activity; content is for personal,
  non-commercial use. robots.txt disallows `/search?` for crawlers.
  This is the same grey zone as the FirstClub unofficial API, but
  Flipkart's wording is explicit — keep it personal/testing, low
  volume, read-only, no redistribution, disclaimer already on Deals
  Scanner.
- No published rate limit for rome.api; bot protection exists
  (PerimeterX-style cookies seen in public captures, Akamai fronting).
  Expect 406 DC switches, possible 429/captcha/soft-blocks (200 with
  empty slots) if volume rises. Hard-stop on 429/block, sequential
  requests with pauses, cache guest session, no proxy rotation, no
  personal account (protects the user's account from flagging/logout).
- Prices are location/store-specific and may differ by membership
  (XtraSaver locked prices), offers and stock; record pincode/store
  with every price point and label freshness, as planned for other
  portals.
- Unofficial API: shape can change without notice (`slots`/widget
  types are UI-driven); parser must fail soft and keep raw snapshots
  for replay, per deal-portals research.

## Sources

- Live guest probes 2027-01-02 (this doc; raw captures in /tmp only).
- Minutes page-fetch gist: https://gist.github.com/ankitt22/90cc329f6f17dd14e0a21f2ad44d060b
  (contains the author's old cookies — do not reuse).
- flipkart-pin-checker README (page/fetch, DC/serviceability fields):
  https://github.com/macintoshtavish/flipkart-pin-checker/blob/HEAD/README.md
- CrawlKing Flipkart spider (slots, PRODUCT_SUMMARY, variant pricing):
  https://deepwiki.com/ahmedaliv/CrawlKing/5.3-flipkart-spider
- INITIAL_STATE product shape: https://browse.sh/skills/flipkart.com/search-and-browse-k7f4nm
  and http://dev.to/burahan/scraping-flipkart-with-python-in-2026-skip-the-css-read-the-pages-json-state-3gni
- Minutes category ids / no official API (vendor claims, indicative):
  https://upscrape.com/scrapers/flipkart-minutes/categories-list ,
  https://www.quickcommerceapi.com/platforms/minutes
- Terms/robots/Affiliate API summaries: https://proxyviews.com/guides/scrape-flipkart ,
  https://www.crawlify.ai/platforms/flipkart ; terms: https://www.flipkart.com/pages/terms

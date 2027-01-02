# Deal portals research — lessons for Deals Scanner

Researched 2027-01-02. How DesiDime, Slickdeals, PriceHistory / price-history.in,
PriceBefore, BuyHatke, Keepa, CamelCamelCamel, Honey (PayPal), CashKaro and
GrabOn work: data collection, price history, deal scoring, alerts, community,
affiliate monetisation, APIs/extensions, legal/ToS — and what Deals Scanner
(FirstClub grocery POC, v2.4, free tier only) should borrow, in priority order.

> Not legal advice. Legal section summarises public sources; take advice before
> any public/commercial launch.

## TL;DR

Every successful portal is one of three archetypes, and the money is almost
always **affiliate commission on outbound clicks**, not subscriptions:

1. **Community deal forums** (DesiDime, Slickdeals) — humans post deals, vote,
   moderators/editors promote the best to a front page. No price database of
   their own; trust comes from votes + comments + editorial checks.
2. **Price-history trackers** (Keepa, CamelCamelCamel, PriceHistory,
   PriceBefore, BuyHatke) — crawlers/extensions record prices over time;
   chart + lowest/average + target-price alert is the product. Trust comes
   from the chart exposing fake "50% off".
3. **Coupon/cashback & checkout assistants** (Honey, CashKaro, GrabOn,
   BuyHatke auto-coupon) — sit at checkout, test codes / activate cashback,
   split affiliate commission with the user.

Deals Scanner is archetype 2 with a grocery twist (whole-catalogue scan of one
portal, verdict vs own history median). It already has the core loop the
trackers have (history, verdict, expected price, tracked, alerts, digest).
The biggest gaps vs these portals: **(a)** no shareable product page / deep
link, **(b)** verdict methodology not published, **(c)** no community signal
(votes/comments/report-wrong-price), **(d)** no keyword/category alerts,
**(e)** no cross-portal comparison, **(f)** no affiliate/outbound-link layer
(deliberately — personal POC), **(g)** history depth is days, theirs is
months–years, so every day of scanning compounds.

## 1. The portals

### 1.1 DesiDime (India, community forum)

- India's largest shopping community; members ("Dimers") find and share deals
  and coupons, all posts open to community votes/feedback; moderators publish
  the best on the home page ("Front Page Deals"). Historically ~95% of content
  user-generated, ~80% revenue affiliate commission, ~20% ads.
  [desidime.com/about](https://www.desidime.com/about),
  [Scroll](https://amp.scroll.in/article/811993/discount-sites-are-raking-in-millions-thanks-to-the-offers-that-make-indian-e-commerce-sites-bleed),
  [YourStory](https://yourstory.com/2015/09/desidime-bootstrap-startup)
- **Link monetisation is automatic**: outbound links users share in forums are
  rewritten to affiliate links (they built this early; first earnings were
  ₹168 on Flipkart affiliate). Front-page placement was explicitly *not*
  pay-to-play — paid FPD offers were turned down; that refusal is their trust
  brand. [YourStory bootstrap](https://yourstory.com/2015/09/desidime-bootstrap-startup)
- **Gamification**: "dimes" virtual currency for posting (daily cap after
  misuse), redeemable for freebies — solved the cold-start community problem.
  [YourStory 2014](http://yourstory.com/2014/04/desidime)
- App adds: verified coupons (community voting), deal alerts with target
  price, price comparison with historical data, store pages, FPD/mega-sale
  notifications. [Play Store](https://play.google.com/store/apps/details/DesiDime_Online_Shopping_Deals_Coupons_Community?id=app.desidime&hl=en_US)
- Disclosure is on the About page: "If you click on links or make purchases,
  we may earn a commission." [desidime.com/about](https://www.desidime.com/about)

**Lesson:** community is a data source and a trust filter, but it needs scale
and moderation. For a POC, borrow the *signals* (vote/report) without the
forum. Never sell ranking — say so publicly; it is cheap and differentiating.

### 1.2 Slickdeals (US, community forum — DesiDime's inspiration)

- Three-stage pipeline: **Hot Deals forum → Popular** (automatic, vote/click/
  view thresholds) **→ Frontpage** (human Deal Editors validate price history,
  reviews, availability, inventory). "Frontpage is earned, not bought."
  [Slickdeals merchant help](https://help.merchants.slickdeals.net/knowledge/how-the-slickdeals-forums-work),
  [Slickdeals Q&A](https://slickdeals.net/f/18766330-from-company-ownership-to-front-page-your-top-slickdeals-questions-answered)
- **Deal alerts by keyword/store/brand/category + minimum rating**, instant or
  daily round-up, email/push. This is the retention engine: users don't browse
  daily, alerts bring them back. [arbitrica summary](https://arbitrica.com/blog/slickdeals-alternative.html)
- **Slickdeals Scout**: a bot that scans retailers for price drops and posts
  them, but does not vote/comment/influence ranking — automation feeds the
  community, clearly separated from human signal. [Slickdeals Q&A](https://slickdeals.net/f/18766330-from-company-ownership-to-front-page-your-top-slickdeals-questions-answered)
- Monetisation: affiliate commissions, sponsored/featured deals (must keep a
  positive community rating), cashback rewards points (1,000 pts = $10).
  [arbitrica](https://arbitrica.com/blog/slickdeals-alternative.html)

**Lesson:** tiered surfacing (all → popular → frontpage) maps directly onto
Deals Scanner sections (All deals → Steals → At your price). Keyword alerts
are the missing alert type. Label automated vs human content.

### 1.3 PriceHistory / price-history.in (India, tracker)

- Tracks Amazon.in + Flipkart selling price (bank/card/coupon offers never
  mixed into history). One page per listing/variant. Shows lowest/highest
  ever (with date), **time-weighted 1-year average** (a price lasting 3 months
  counts 3×), 30/90-day lows, and big-sale lows (Prime Day, Great Indian
  Festival, Big Billion Days). [price-history.in/methodology](https://price-history.in/methodology)
- **Published verdict rules**: Good time to buy = within 2% of 1-year low;
  Fair = at/below 1-year average; Better to wait = above average…; needs
  ≥10 days of prices and a check in last 7 days; "We don't forecast."
  Price-drop listing = fell, still in stock, and (lowest on record OR ≥5%
  below average). [methodology](https://price-history.in/methodology)
- App/extension: 1M/3M/6M/1Y charts, drop-probability gauge (7/15/30 days),
  target + back-in-stock alerts (30 free), cross-store compare, deals feed
  filters, sale calendar, share-link/paste-link tracking, wishlist, report
  incorrect price. Extension stores data in browser; only product ID/price/
  offers/PIN sent to server for the 3 main stores.
  [Play Store](https://play.google.com/store/apps/details?id=in.pricehistory.app&hl=en_AU),
  [Chrome Web Store](https://chromewebstore.google.com/detail/price-history-price-track/agccifdcgciljchfofenkoboeehkmjkl)

**Lesson:** publishing the exact verdict maths is a trust feature — Deals
Scanner should do the same (About page). Time-weighted average/median beats
point-count median when scans are irregular. Minimum-data and freshness gates
before showing a verdict. Sale-event lows are a nice grocery analogue
("lowest during Member Days" etc. — only if such events exist on FirstClub).

### 1.4 PriceBefore (India, tracker, no install)

- Paste a product link → chart with lowest/highest marked; catalogue grows
  from category listings **plus links shoppers paste** (demand-driven
  coverage, hundreds of thousands of products). Regular re-checks, each price
  change stored with date. [pricebefore.com/help/about](https://www.pricebefore.com/help/about/)
- Alerts: target price → email; 3 tracked without account, 30 with free
  account (account = alert capacity, a soft signup funnel).
- Funded by ads + affiliate links; states no store pays to show/hide prices,
  not affiliated. Prices shown before card/bank offers.
  [about](https://www.pricebefore.com/help/about/)

**Lesson:** paste-a-link is the cheapest catalogue expansion and the natural
share/SEO unit. Guest allowance → account upsell is a clean funnel if Deals
Scanner ever opens up. (FirstClub has no public product URL yet — see TODO
exploration; paste-link waits on that.)

### 1.5 BuyHatke (India, extension + app, since 2015)

- Extension overlays on Amazon/Flipkart/Myntra/Ajio/Meesho/Nykaa product pages:
  price-history graph (~3 months, 1M/3M/6M/1Y), cross-store comparison,
  Watch Price target alerts (email/push/Telegram), **auto-coupon at checkout**
  (tries codes, applies best), Lookalike (similar cheaper products), Deal
  Scanner verdict panel, Spend Lens (scans your order history after you sign
  in to stores). No mandatory login; guest works, sign-in syncs alerts.
  [App Store](https://apps.apple.com/in/app/price-tracker-coupon/id6476868488),
  [extension review](https://goodroid.mediadoma.com/chrome-extension/buyhatke-price-history-tracker-spend-lens),
  [techsprohub](https://techsprohub.com/buyhatke-price-tracker/)
- **Data collection**: own crawlers visit product pages several times a day
  recording price/seller/offers, **plus the extension sends anonymous price
  snapshots from users' browsing** — crowdsourced telemetry makes popular
  items update many times a day, niche items daily. This is the standard
  tracker trick: users' browsers are the crawler fleet.
  [techsprohub](https://techsprohub.com/buyhatke-price-tracker/)
- Monetisation: affiliate commissions, ads, paid listings.
  [businesstories](https://businesstories.com/tools/buyhatke/)
- Costs/risks: extension must read pages you visit (privacy scrutiny), graph
  window short (~3 months), breakage when stores change markup.

**Lesson:** overlay-at-point-of-decision is why extensions win; a web app
must compensate with alerts/digest (already have) and shareable pages.
Crowdsourced snapshots are powerful but a privacy/consent minefield — not for
a personal POC. "Best time to buy" hint + % below usual price label = our
verdict, already equivalent.

### 1.6 Keepa (Amazon-only, global incl. India)

- Free: price chart on Amazon product page (Amazon/new/used/FBA/FBM/Warehouse/
  Lightning lines), price watches + alerts (email/Telegram/push/RSS/webhook),
  deals feed, apps, no account needed. History back to 2011; tracked products
  refreshed at least hourly.
- **Paid is data, not deals**: Keepa Pro €29/mo adds sales-rank, Buy Box,
  offer/stock history + Product Finder for resellers; Data API from €49/mo
  (token-rate limited). [sellersonar](https://sellersonar.com/blog/compare/keepa-vs-camelcamelcamel/),
  [revenuegeeks](https://revenuegeeks.com/compare/keepa-vs-camelcamelcamel),
  [amazonfba](https://amazonfba.org/compare/keepa-vs-camelcamelcamel)
- Alert triggers per price type + back-in-stock; wishlist import tracks a
  whole list in one paste.

**Lesson:** the only portal here charging users — and it charges for
*seller research data*, not shopper alerts. Shopper side stays free,
affiliate/ad funded. Wishlist/buy-again import = our FirstClub buy-again
list; auto-track those (see ideas).

### 1.7 CamelCamelCamel (Amazon-only, simplest tracker)

- Free, no paid tier: chart (Amazon / 3rd-party new / used, high/low/average),
  email alert when price drops below your number, RSS, wishlist import,
  Camelizer extension (click icon → chart + watch). Funded by affiliate tags
  + ads. No public API, no app. [sellersonar](https://sellersonar.com/blog/compare/keepa-vs-camelcamelcamel/),
  [amazonfba](https://amazonfba.org/compare/keepa-vs-camelcamelcamel)

**Lesson:** a decade-plus of survival on one chart + one email. Simplicity
and a single clear promise beat feature sprawl — relevant restraint for the
POC. Set alerts at prices the product has actually reached (show lowest-ever
next to the target input — we already show lowest in the modal).

### 1.8 Honey / PayPal Honey (checkout assistant, US-centric)

- Extension tests coupon codes at checkout across 30,000+ sites, applies best;
  Droplist price-drop alerts; Amazon seller comparison incl. shipping/Prime +
  price history; PayPal Rewards points. Free; merchants pay affiliate
  commissions, part shared back as rewards. Acquired by PayPal 2020 (~$4B).
  [Chrome Web Store](https://chromewebstore.google.com/detail/honey-automated-coupons-r/bmnlcjabgnpnenekpadlanbbkooimhnj?hl=en-US),
  [dealsites](https://dealsites.com/sites/honey),
  [devmixa](https://devmixa.com/software/honey/)
- **Cautionary tale**: since Dec 2024, creator lawsuits allege affiliate
  cookie overwriting (commission hijacking), user base and store coverage
  shrank, affiliate networks dropped it, Chrome tightened disclosure rules.
  [devmixa](https://devmixa.com/software/honey/),
  [akta](https://akta.pro/company-profiles/0003b6z/honey)

**Lesson:** affiliate attribution must be transparent and last-click honest;
overwriting others' attribution destroys trust and invites litigation.
Auto-coupon testing also stresses merchant ToS. Not applicable to grocery
POC now; remember if outbound links ever monetise.

### 1.9 CashKaro / GrabOn (India, coupon + cashback)

- CashKaro: click through its link, buy, affiliate commission split back as
  cashback (pending → confirmed after retailer validates/return window),
  withdrawable to bank/gift card; coupons stack where retailer allows.
  GrabOn: breadth-first coupon catalogue, codes before checkout, revenue from
  merchant commissions via networks (CJ, Admitad) + direct deals.
  [CashKaro guide](https://cashkaro.com/blog/best-coupon-apps-in-india/169608),
  [Cuelinks](https://www.cuelinks.com/blog/top-affiliate-website-examples-india-traffic-earnings-insights/)
- Affiliate networks (Cuelinks, Admitad, CJ, vCommission etc.) are the
  plumbing: one integration → hundreds of merchants, link rewriting,
  tracking, payouts. Commission typically a few % of sale (category
  dependent); cashback portals keep a share, pass rest to user.

**Lesson:** if Deals Scanner ever monetises, join a network rather than
negotiating per-merchant — but grocery/quick-commerce affiliate programmes
are thin/absent (FirstClub/Instamart/Zepto are app-first, no public affiliate
programme found in portals research), so monetisation is theoretical.
Cashback confirmation lag (weeks) is a UX cost to avoid promising.

## 2. Cross-cutting mechanics

### Data collection
- **Crawlers** on product/category pages, several times/day for popular items,
  less for long tail; store price *changes* with timestamps, not every poll
  (write-on-change). [BuyHatke](https://techsprohub.com/buyhatke-price-tracker/),
  [PriceBefore](https://www.pricebefore.com/help/about/)
- **Extension telemetry**: users' browsers report prices they view —
  freshness scales with user base; needs clear consent/privacy policy.
- **User-submitted**: DesiDime/Slickdeals posts, PriceBefore paste-a-link —
  demand-driven coverage, zero crawl cost, needs moderation/dedupe.
- **Official APIs are mostly closed to trackers**: Amazon PA-API deprecated;
  replacement Creators API is Associates-only (10 qualifying sales/30 days),
  cache ≤24h, and its licence **forbids price-tracking/alerting sites** and
  aggregation without consent. [apiforagents](https://apiforagents.dev/guides/amazon-product-data-api),
  [pricepirate](https://pricepirate.com/en/blog/posts/amazon-price-api/)
  Flipkart/others similar affiliate-API gating. Hence trackers crawl or use
  extensions despite ToS friction.
- Deals Scanner today: owner's-session scanner → ingest (credentials off
  server), ~80 searches, 3×/day. Equivalent to a 1-user extension fleet.
  Fine at POC scale; does not generalise to other users' portals/accounts.

### Price history & deal scoring
- Universal stats: lowest/highest ever (+date), average (time-weighted best),
  30/90-day low, % below usual, days since last at this price, volatility.
- Verdicts are rule-based and published (price-history.in) or opaque
  "scanner" scores (BuyHatke). Published rules + minimum-data gates +
  freshness stamps build trust; fake-discount detection = compare vs history,
  never vs MRP. India-specific: MRP inflation is the main trick — sellers
  raise MRP, keep selling price, discount % jumps.
  [pickryt](https://pickryt.com/blog/how-to-spot-fake-discounts-india-ecommerce-sales)
- Keep offers (bank/card/coupon) **out** of price history; show separately.
- Community score (votes, comments, "worked for me") is a second,
  independent signal layered over price data (DesiDime/Slickdeals).

### Alerts
- Types: target price (universal), any-drop, back-in-stock, keyword/category/
  brand (Slickdeals), frontpage/mega-sale (DesiDime), digest vs instant.
- Channels: email first, then push/Telegram/RSS/webhook. Quiet hours, snooze,
  dedupe (don't re-alert same price), alert history page.
  [Price History extension](https://chromewebstore.google.com/detail/price-history-price-track/agccifdcgciljchfofenkoboeehkmjkl)
- Caps as funnel: 3 guest / 30 account (PriceBefore), 30 free (PriceHistory).

### Community
- Votes, comments, report-expired/wrong-price, reputation/gamification
  (dimes), moderator/editor promotion, anti-shill rules, labelled staff/
  sponsored content, "earned not bought" ranking.
- Cold start is the hard part (DesiDime: 5–6 months struggle → incentives).
  A POC with a handful of users should use lightweight signals only.

### Monetisation
- Affiliate commission (dominant), ads, sponsored/featured (labelled, must
  keep community rating), cashback split, data/API subscriptions (Keepa —
  seller side), rewards points as retention.
- Disclosure everywhere: About page, footer, "links may be affiliate links"
  on extension listings. Attribution honesty is existential post-Honey.

### Extensions / APIs
- Extension = point-of-decision overlay + telemetry + auto-coupon; costs:
  store review, privacy disclosure, markup breakage, Manifest V3 limits.
- Public APIs: Keepa (paid, tokenised) is the exception; CamelCamelCamel
  none; trackers generally don't give data away. Deals Scanner's JSON API +
  planned MCP is already ahead of most — keep it read-only, rate-limited,
  keyed if public.

## 3. Legal / ToS (summary, not advice)

- India has no scraping-specific statute; risk assembles from IT Act §43/66
  (access without permission), Contract Act (ToS you accepted, esp. logged-in
  accounts), Copyright Act (facts unprotected — *EBC v Modak* minimum
  creativity; curated compilations/descriptions/images can be protected),
  DPDP Act 2023 (personal data). Public facts (prices/stock) at modest rate,
  no login, no creative content/personal data = low risk; behind-login,
  bypassing blocks/CAPTCHAs, republishing content = high risk.
  [Prodigy Legal](https://www.prodigylegal.com/corporate-counsel/guides/web-scraping-and-api-terms-legality-india),
  [LawRato](https://lawrato.com/indian-kanoon/civil-law/is-web-scraping-legal-in-india-what-a-business-can-and-cannot-collect-3192)
- Portal ToS usually prohibit automated collection (e.g. BigBasket clauses
  noted in portals research); account closure is the practical sanction,
  plus injunction/damages claims. Respect robots.txt/rate limits, identify
  honestly, hard-stop on 429/blocks, never circumvent.
- Affiliate programme terms can forbid the tracker use-case outright
  (Amazon Creators API: no price tracking/alerting, 24h cache cap).
  [apiforagents](https://apiforagents.dev/guides/amazon-product-data-api)
- Advertising/consumer: affiliate/sponsored content needs clear disclosure
  (ASCI influencer/advertising guidelines; Consumer Protection Act e-commerce
  rules on misleading discounts — showing fake % off could itself be a
  problem, which is precisely what history-verdicts defend against).
  Prices must be timestamped, "verify before buying" disclaimer kept.
- Personal-data: user emails/prefs = DPDP obligations (consent, purpose,
  deletion). Current POC (Google sign-in, own prefs, disclaimer, personal
  use) is proportionate; public launch would need privacy policy, grievance
  contact, data-deletion path.
- Images: product photos are copyrighted — thumbnails decision (not
  including) also avoids this. Brand names nominative use only, no implied
  affiliation (disclaimer already says so).

**Practical posture for Deals Scanner:** personal/testing use, owner's own
account/session, low frequency (3×/day), read-only, no credential storage, no
cart/checkout automation for others, no republishing portal content beyond
factual price/name, disclaimer + not-affiliated, stop if portal objects.
That is the lowest-risk corner of the map. Any public/commercial step
re-opens ToS, DPDP, disclosure and affiliate questions — decide then.

## 4. Gap analysis vs Deals Scanner v2.4

Already at parity or better: whole-catalogue history, median-based verdict +
inflated-MRP flag, expected price (own + admin-suggested), tracked,
uninterested, At-your-price/Waiting/Steals sections, in-app alerts + 17:30
email digest, sparkline, sort/filter/pagination, JSON API, logs/metrics,
disclaimer, dark mode. Grocery whole-catalogue scanning is actually rarer
than product-page tracking — keep it.

Gaps: published methodology; time-weighted stats + 30/90-day lows + "last at
this price" date; shareable product page/deep link; keyword/category/brand
alerts; back-in-stock alerts; report-wrong-price / vote signal; buy-again
auto-tracking; cross-portal same-product comparison (needs portal:externalId
migration + matching); sale-event lows; alert preferences (quiet hours,
instant vs digest, snooze); data export/API keys; extension (deferred —
FirstClub is app-first, no web product page to overlay).

## 5. Prioritised ideas (free-tier implementable)

### P0 — cheap, high trust/value (days)
1. **Publish methodology** on About: exact verdict thresholds, median,
   inflated-MRP rule, minimum history, scan times, "offers excluded",
   "ranking never sold". (price-history.in, DesiDime)
2. **Richer stats per product**: time-weighted usual price, 30/90-day low,
   lowest-ever date, "last at this price: X days ago", % below usual —
   all from existing history array; show in modal/row + API.
3. **Freshness + confidence labels**: "checked 2h ago · 14 price points ·
   verdict confidence low/high"; suppress steal verdict under N points/days.
4. **Shareable product view**: `?fsn=` deep link opening product detail
   (chart, stats, verdict) + copy/WhatsApp share — the PriceBefore unit,
   works without FirstClub product URLs. Add OG meta for link previews.
5. **Report wrong price / 👍👎 deal vote** (signed-in, one per user):
   lightweight community signal, admin sees reports in Logs; auto-flag
   products with reports. (DesiDime/Slickdeals-lite, no forum)

### P1 — retention (1–2 weeks of POC time)
6. **Keyword/category/brand alerts**: "alert me: category Dairy, verdict
   steal" or keyword "pistachio" → in-app + digest section. (Slickdeals)
7. **Back-in-stock alerts** for tracked/waiting items (stock already ingested).
8. **Buy-again auto-track**: import owner's buy-again list as tracked +
   suggested expected = usual price; "your usuals at good price" digest
   section. (Keepa wishlist import)
9. **Alert preferences**: instant vs digest-only, quiet hours, snooze item
   7/30 days, alert history page. Dedupe already; add re-alert only if price
   drops further.
10. **Price-drop feed page**: "dropped today / lowest-ever today" ranked by
    % below usual (price-history.in drop rule: in stock + lowest-ever or
    ≥5% below average). Shareable daily page.
11. **Unit-price normalisation** (₹/100g, ₹/L) for grocery comparison —
    portals don't do this well; genuine grocery edge. Parse qty already stored.

### P2 — bigger bets (only if POC grows)
12. **Cross-portal comparison** (Instamart/Zepto per portals doc): composite
    keys, product matching (brand+qty+name fuzzy, admin-confirm), same-item
    price table. The BuyHatke core feature; hardest data problem here.
13. **Paste-a-link / submit-a-deal**: user submits portal link or deal,
    admin approves (Donor Connect pattern), becomes tracked product.
    (PriceBefore/DesiDime) — waits on public product URLs.
14. **Community layer**: comments on product page, reputation points for
    reports/votes that prove right, weekly top-deals digest. Only with real
    users; moderation cost is real.
15. **Browser extension** for Amazon/Flipkart product pages showing Deals
    Scanner history/verdict — only if those portals are added; privacy
    policy + store review overhead.
16. **Affiliate layer**: join network (Cuelinks/Admitad), rewrite outbound
    links, disclosure page, never sell ranking. Only on public launch and
    only where programmes exist; grocery likely none.
17. **Paid data/API**: Keepa-style — not for personal POC; note as the only
    proven user-pays model, and it's seller-side.

### Explicitly not borrowing
- Auto-coupon checkout automation / cookie overwriting (Honey risk).
- Extension telemetry from other users' browsing (consent/privacy).
- Cashback wallet (confirmation lag, payout ops, KYC/tax).
- Scraping behind other users' logins, CAPTCHA/block circumvention,
  high-frequency crawling. Keep 3×/day owner-session model.
- Paid placement in rankings — adopt "earned, not bought" as a stated rule.

## Sources

- DesiDime: https://www.desidime.com/about ·
  https://amp.scroll.in/article/811993/discount-sites-are-raking-in-millions-thanks-to-the-offers-that-make-indian-e-commerce-sites-bleed ·
  https://yourstory.com/2015/09/desidime-bootstrap-startup ·
  http://yourstory.com/2014/04/desidime ·
  https://play.google.com/store/apps/details/DesiDime_Online_Shopping_Deals_Coupons_Community?id=app.desidime&hl=en_US
- Slickdeals: https://help.merchants.slickdeals.net/knowledge/how-the-slickdeals-forums-work ·
  https://slickdeals.net/f/18766330-from-company-ownership-to-front-page-your-top-slickdeals-questions-answered ·
  https://arbitrica.com/blog/slickdeals-alternative.html
- PriceHistory: https://price-history.in/methodology ·
  https://play.google.com/store/apps/details?id=in.pricehistory.app&hl=en_AU ·
  https://chromewebstore.google.com/detail/price-history-price-track/agccifdcgciljchfofenkoboeehkmjkl
- PriceBefore: https://www.pricebefore.com/help/about/
- BuyHatke: https://apps.apple.com/in/app/price-tracker-coupon/id6476868488 ·
  https://goodroid.mediadoma.com/chrome-extension/buyhatke-price-history-tracker-spend-lens ·
  https://techsprohub.com/buyhatke-price-tracker/ ·
  https://businesstories.com/tools/buyhatke/
- Keepa/CamelCamelCamel: https://sellersonar.com/blog/compare/keepa-vs-camelcamelcamel/ ·
  https://revenuegeeks.com/compare/keepa-vs-camelcamelcamel ·
  https://amazonfba.org/compare/keepa-vs-camelcamelcamel
- Honey: https://chromewebstore.google.com/detail/honey-automated-coupons-r/bmnlcjabgnpnenekpadlanbbkooimhnj?hl=en-US ·
  https://dealsites.com/sites/honey · https://devmixa.com/software/honey/ ·
  https://akta.pro/company-profiles/0003b6z/honey
- CashKaro/GrabOn: https://cashkaro.com/blog/best-coupon-apps-in-india/169608 ·
  https://www.cuelinks.com/blog/top-affiliate-website-examples-india-traffic-earnings-insights/
- Fake discounts India: https://pickryt.com/blog/how-to-spot-fake-discounts-india-ecommerce-sales
- Amazon API terms: https://apiforagents.dev/guides/amazon-product-data-api ·
  https://pricepirate.com/en/blog/posts/amazon-price-api/
- Scraping law India: https://www.prodigylegal.com/corporate-counsel/guides/web-scraping-and-api-terms-legality-india ·
  https://lawrato.com/indian-kanoon/civil-law/is-web-scraping-legal-in-india-what-a-business-can-and-cannot-collect-3192

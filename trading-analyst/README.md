# Trading Analyst (POC v0.4)

Sample/testing project — **not investment advice**, not live trading.
Login-gated watchlist groups for Indian (NSE) stocks: the idea is
analysis based on past historical data, for the stocks each user
selects. No data is shown before login.

Served via the [sagacious-projects gateway](../sagacious-projects/) at
`/trading-analyst/`; also runs standalone (see below).

## Purpose

- Let a user keep named **watchlist groups** of NSE stocks they are
  interested in (e.g. "Long-term", "Banking", "Watch closely") instead
  of tracking the whole market.
- Show current price and % change vs previous close for just those
  stocks, refreshed periodically — enough for analysis, not trading.
- Historical chart per selected stock (tap a stock row): 1M/3M/6M/1Y/5Y/Max
  daily close, period change, high/low — fetched on demand, cached 24h.

## Architecture

- Zero-dependency Node (`server.js`, `public/index.html|app.js|style.css`),
  Node >= 18, same patterns as collecting-polls: Google tokeninfo
  sign-in, httpOnly session cookie, CSP/security headers, POST rate
  limit (30/min/IP), Neon JSONB state when `DATABASE_URL` is set,
  local JSON file otherwise.
- **Mounting contract:** `server.js` exports `handle(req, res, basePath)`
  and `init()`. The gateway mounts it at `/trading-analyst`; standalone
  (`node server.js`) uses basePath `''`. The handler strips the prefix,
  scopes the session cookie `Path` to it, and the frontend detects the
  prefix (`BASE` in `public/app.js`) for all API fetches; asset links
  are relative, so they resolve under either root.
- **State:** whole app state is one JSONB row. Table defaults to
  `app_state_trading` (override: `STATE_TABLE`, validated as a plain
  SQL identifier), distinct from collecting-polls' `app_state`, so one
  Neon database can host both. Locally: `data/trading.json`
  (gitignored). State shape: `users`, `sessions`, `groups`
  (watchlists: owner, name, symbols), `prices` (per symbol), `historyCache`
  (`SYM|range` → points, 24h TTL, max ~200 entries),
  `stockMaster`, `masterUpdatedAt`.
- Background work starts in `init()` (idempotent): daily stock-master
  refresh check, 10-minute price refresh. On Render free tier these
  only run while the service is awake; they catch up on wake.

## Data sources

| Data | Source | Notes |
|---|---|---|
| Stock master (symbol + company name) | NSE equity list CSV: `https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv` | ~2,669 symbols when fetched 2027-01-01. Browser UA + Referer headers. Seed of ~120 major NSE symbols hardcoded so search works before/without a refresh. |
| Prices | Yahoo Finance chart API: `https://query1.finance.yahoo.com/v8/finance/chart/<SYMBOL>.NS?interval=1d&range=5d` | Uses `regularMarketPrice`, `chartPreviousClose`/`previousClose`, currency, exchange from response meta. Unofficial API — may break/rate-limit; failures keep the old price marked stale. |
| History | Yahoo Finance chart API: `https://query1.finance.yahoo.com/v8/finance/chart/<SYMBOL>.NS?interval=1d&range=<range>` | Daily OHLCV (+ adjclose when present), fetched **on demand** only when a user opens a stock in their groups — never bulk-stored. Cached in state 24h per symbol+range. |

No paid data feeds (free-only rule). Prices are indicative/delayed —
never present them as live trading data.

## Refresh logic

- **Stock master:** refreshed on startup if older than 24h (or still
  the seed), then checked hourly; also manually via the "refresh list"
  link / `POST /api/stocks/refresh-master` (login required). New
  listings are infrequent, so daily is plenty. On failure the existing
  list is kept and the error logged.
- **Prices:** every 10 minutes, **only for symbols present in some
  user's groups** — never the whole market. Also on startup, manually
  via "Refresh prices" / `POST /api/prices/refresh`, and promptly
  (async, non-blocking) when a stock is added. Overlapping runs are
  skipped. Per-symbol failures keep the previous price with
  `stale: true`; the UI shows price, % change vs previous close, and
  last-updated time (with "stale"/"pending" markers).

## Historical data

- Tap/click a stock row → detail modal with range buttons
  (1M 3M 6M 1Y 5Y Max), SVG line chart of daily close, latest close,
  period change %, period high/low.
- Server fetches Yahoo chart API on demand and caches points in
  `db.historyCache` for 24h (key `SYM|range`, pruned to ~200 entries,
  oldest out). Fresh cache is served with `cached: true`; if a refresh
  fails, stale cache is served (`stale: true`) instead of erroring.
- Only symbols in the requesting user's groups are allowed — history
  is never fetched/stored for the whole market.

## Groups (watchlists)

- After login: create / rename / delete named groups; search NSE
  symbols or company names (`GET /api/stocks?q=`, symbol-prefix matches
  first, max 20) and add/remove stocks per group. Unknown symbols are
  rejected (400). Groups are private to their owner.
- API (all login-required except config/me/auth):
  `GET|POST /api/groups`, `PUT|DELETE /api/groups/:id`,
  `POST /api/groups/:id/stocks`, `DELETE /api/groups/:id/stocks/:symbol`,
  `GET /api/stocks?q=`, `POST /api/stocks/refresh-master`,
  `POST /api/prices/refresh`,
  `GET /api/history/:symbol?range=1mo|3mo|6mo|1y|5y|max`
  (symbol must be in the user's groups, else 403; returns
  `{symbol, range, points:[{t,o,h,l,c,v}], cached, fetchedAt}`).

## Auth

- Google Sign-In only (Continue with Google on the landing page;
  nothing else is visible before login). Browser ID token verified
  server-side via Google `tokeninfo`, audience checked against
  `GOOGLE_CLIENT_ID`. Name + email captured.
- Session: random token in httpOnly, Secure, SameSite=Lax cookie,
  `Path` scoped to the mount prefix (`/trading-analyst` via gateway,
  `/` standalone), 30-day max age. Logout deletes the session.
- The OAuth origin is the **gateway origin** when mounted
  (e.g. `https://sagacious-projects.onrender.com`) — one shared OAuth
  client for all gateway POCs. Standalone needs its own origin
  (`http://localhost:3000` locally).

## Env vars

See `.env.example`. No secrets in repo — Render secret env only.

| Var | Required | Notes |
|---|---|---|
| `GOOGLE_CLIENT_ID` | For sign-in | Public identifier; copy exactly from Google Cloud console. Without it the landing page says sign-in is not configured. |
| `DATABASE_URL` | In production | Neon Postgres connection string (secret). Without it, local JSON file. |
| `STATE_TABLE` | No | Default `app_state_trading`. |
| `PORT` | No | Default 3000; Render sets it. |

## Run locally

```sh
# Standalone
cd trading-analyst
GOOGLE_CLIENT_ID=<client id> node server.js   # http://localhost:3000

# Via gateway (how it deploys)
cd ../sagacious-projects
GOOGLE_CLIENT_ID=<client id> node server.js   # http://localhost:3000/trading-analyst/
```

## Deploy steps (free tier only)

Deployed as part of the gateway service — no separate service:

1. Gateway service `sagacious-projects` in root `render.yaml`
   (rootDir `sagacious-projects`, build no-op, start `node server.js`)
   auto-deploys on push to `main`. **First deploy:** verify in Render
   logs that `../trading-analyst` is present in the build and the app
   mounts (check `/trading-analyst/` and footer version).
2. One OAuth Web client for the gateway in the generic
   "Sagacious Projects" Google Cloud project (billing NOT enabled),
   display name e.g. "Sagacious Projects", authorised origins =
   gateway URL + `http://localhost:3000`. Client ID → Render env
   `GOOGLE_CLIENT_ID` (copy exactly; verify sign-in end-to-end).
3. Neon Postgres (free) for the gateway; connection string →
   Render secret env `DATABASE_URL`. Trading state lands in
   `app_state_trading`.
4. Bump footer version on every deploy (v0.1 → v0.2 …) and verify the
   live footer + `/trading-analyst/api/stocks` returns 401 signed out.

If it graduates: give it its own Render service (rootDir
`trading-analyst`), OAuth client/origin and Neon DB, and redirect the
gateway path. The code already runs standalone for that move.

## Roadmap

- Indicators on history (moving averages, ranges)
- Simple indicators/analysis on past data (moving averages, ranges)
- Alerts (e.g. price moves beyond a threshold) — email via the
  existing Gmail setup, opt-in only
- BSE symbols alongside NSE
- Portfolio/holdings view (quantity, average cost) if users ask
- Graduate to own service/URL if it gets real usage

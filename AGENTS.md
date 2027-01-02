# AGENTS.md — guidance for AI coding agents working in this repo

This file is for Muse, Claude Code, Codex, and any other agent working
on **sample-pocs**. Read it before making changes. `CLAUDE.md` points here.

## What this repo is

- Public repo **github.com/sagacious-projects/sample-pocs**: a collection
  of small trial / proof-of-concept apps by Sagacious Projects.
- Each gateway POC is a self-contained folder under
  `sagacious-projects/apps/`, zero-dependency Node
  (`server.js`, `public/`, own README). Prefer simple code over
  frameworks.
- Everything is **testing/draft**. Never put real/production data here.
  Keep the testing/draft notice visible in each POC's UI until the
  owner says testing is done.
- Owner: Nithin. Projects account: **sagacious.projects@gmail.com**
  (GitHub username `sagacious-projects`, sign in with Google — there is
  no GitHub password).

## Hard rules

1. **Free only.** Never enable billing, add a payment method, or use a
   paid service/tier without the owner's explicit approval. Render
   free, Neon free, Google Cloud with billing NOT enabled.
2. **No secrets in the repo, chat, or docs.** Passwords, OAuth client
   secrets, refresh tokens, database connection strings, OTPs live
   only in Render secret env settings or the owner's password manager.
   OAuth *Client IDs* are public identifiers and may be recorded.
3. **Copy Client IDs exactly from the console** and verify sign-in
   end-to-end before sharing. (Lesson from 2027-01-01: a wrongly
   recorded Client ID caused Google Error 401 invalid_client; a Gmail
   refresh token later failed `invalid_grant` after a secret mismatch —
   regenerate secret + token together and update all env values at once.)
4. **Version footer:** every app shows its version in the footer on all
   screens. **Increment on every deploy** (v1.0 → v1.1 → v1.2 …; major
   bump only when the owner decides). After deploying, verify the live
   footer shows the new version — a failed deploy silently leaves the
   previous version live, and the footer is how we catch it.
5. **Verify deploys:** after push, check the live URL, footer version,
   home page and key endpoints (e.g. unauthenticated API → 401). Check
   Render Events/logs if the version did not change. Test the server
   actually starts locally (`node server.js` + curl), not just
   `node --check` — a missing function once passed syntax check and
   crashed every deploy.
6. Update docs/planning in the same commit as the change they describe.
7. **Observability standard (all apps, incl. future):** use
   `sagacious-projects/shared/observability.js` (Collecting Forms keeps
   an identical copy — keep in sync). Every app exposes
   `GET /api/health`, `/api/metrics`, `/api/logs`; track requests,
   `sign_in` and key events; never log secrets/PII (module sanitises).
   Dashboard/log search/alerts: **Grafana Cloud Free only** (owner
   decision 2027-01-02) via env-gated Loki + Influx-line-protocol push
   — no env = no-op. Setup + dashboard: `docs/observability.md`,
   `docs/grafana-dashboard.json`. Other tools deferred in
   `planning/TODO.md`.

## Architecture: gateway for newer POCs

- **Collecting Forms** (`collecting-polls/`) predates the gateway and
  keeps its **own** Render service/URL
  (https://collecting-polls.onrender.com, footer v1.2). Do not move or
  rename it; shared links depend on it. The gateway only links to it.
- **Gateway** (`sagacious-projects/`, footer v0.20): one Render free
  service serving newer POCs under paths, sharing one Google OAuth
  origin/client and one Neon database (separate state table per app):
  - `/` — project index
  - `/trading-analyst/` — Trading Analyst (footer v0.5)
  - `/deals-scanner/` — Deals Scanner (footer v0.6)
  - `/donor-connect/` — Donor Connect (footer v0.10)
  - `/<future-poc>/` — future POCs mount the same way
- Mounting contract for a POC: `server.js` exports
  `handle(req, res, basePath)` and `init()`, still runs standalone
  (`require.main === module` listens); frontend fetch/asset paths are
  prefix-aware (relative assets, `BASE` detection); session cookie
  `Path` scoped to the base path; distinct Neon state table
  (`app_state_<poc>`, env-overridable, validated identifier).
- If a POC graduates, move it to its own service/URL and redirect the
  gateway path. Until then, do not create per-POC Render services,
  OAuth clients or databases.
- Render rootDir note: gateway apps live inside the rootDir at
  `sagacious-projects/apps/<poc>/` and are required as
  `./apps/<poc>/server.js`, so they are always in the Render build.

## Current POCs

### Collecting Forms (`collecting-polls/`, v1.2)

- Forms/surveys/quick polls (polls merged into forms 2027-01-01; old
  `?poll=` links still work), groups with CSV upload, invitations,
  responded/pending tracking, reminders, public polls by Admin,
  About/Contact/Blog pages.
- Identity is always explicit: anonymous / manual email / Google
  account, nothing pre-selected. Creator cannot answer own form.
  Responses are versioned (form version + response version + history);
  edit-response supported.
- Email: creator chooses instant-per-response or final summary at end
  (CSV attached, Excel-ready; default). Public polls send no email.
  Gmail API from sagacious.projects@gmail.com; env `GMAIL_CLIENT_ID`,
  `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` (secret, Render only).
  Without Gmail vars, mail queues to `data/outbox.json`.
- Storage: Neon Postgres free (project collecting-polls, AWS
  Singapore) via `DATABASE_URL`; JSON file only for local dev.
  Deploys/restarts do not wipe data.
- Launch plan: friends/family testing, then Reddit/LinkedIn/X.

### Trading Analyst (`sagacious-projects/apps/trading-analyst/`, v0.5, via gateway)

- Login-gated watchlist groups for Indian (NSE) stocks; no data
  before Google login. No charts yet.
- Stock master from NSE equity CSV (daily refresh, seed fallback);
  prices from Yahoo Finance chart API every 10 minutes, **only for
  symbols in some user's groups**. Not investment advice; not live
  trading.
- State table `app_state_trading`. Detailed README in the folder.

### Deals Scanner (`sagacious-projects/apps/deals-scanner/`, v0.6, via gateway)

- Grocery deal scanner; FirstClub enabled, Flipkart/Amazon/BigBasket/
  Zepto shown disabled. Browsing public; Google sign-in (gateway client)
  for per-user expected prices (min ₹1, 0 = not worth) and ⭐ tracking.
  Roles: owner email = admin (his expected prices are labelled defaults
  for others), everyone else user. Price history stored per product;
  verdict (steal/good/ok/inflated), threshold and history-expected price
  derived from history median/min, not MRP. Tracked + steal-deals
  sections, category/discount filters, logs in UI + `GET /api/logs`,
  JSON API (`/api/deals`, `/api/products/:fsn`, `/api/portals`,
  `/api/me`, `/api/prefs`) for AI filtering.
- FirstClub search requires a logged-in session (guest = 401), and no
  credentials live on the server: `POST /api/scan` tries guest search and
  logs the limitation; real data arrives via `POST /api/ingest` from the
  local Muse scanner. State table `app_state_deals`. Detailed README in
  the folder.

### Donor Connect (`sagacious-projects/apps/donor-connect/`, v0.10, via gateway)

- Blood donor/request matching: donor registration (blood group,
  pincode, private phone, availability, consent), blood requests
  admin-approved before donors see them, pincode + compatibility
  search, contacts disclosed only after a donor volunteers, response
  stages (responded/confirmed/donated/completed/withdrawn),
  multi-donor + blood-bank fulfilment tracking, required hospital letter photo (client-resized JPEG, private to creator/admin, verified badge on share page, admin `shareLetter` toggle), easy one-screen request creation with WhatsApp/copy share link (`?request=<id>` public landing, inline donor registration, compatibility-gated volunteering), seeded Hyderabad
  hospitals/blood banks with admin CRUD + CSV import, OpenStreetMap
  links, live landing stats + Leaflet/OpenStreetMap map
  (hospital/blood-bank markers, open-request markers approx. by pincode,
  geolocation nearest lists, public `GET /api/stats`), community admins (registered donors request role with reason/area; super-admin owner approves/rejects/revokes; approved admins get all admin powers except managing admins; roles super/admin/user resolved per request), blog/about/contact (seeded guides: donating, requesting, eligibility, after-care, scam safety; user experience/thank-you posts pending admin approval; admin/seeded posts featured ⭐ first incl. search, admin can toggle featured on approved posts), scam-safety disclaimer on all pages + WhatsApp share text (voluntary unpaid, never pay, verify patient/letter, medical decisions by hospital, platform only connects), recognition medals (first/3/5/10 donations, verified volunteer hours 5/25, community admin; self-reported hours admin-verified, admin can log verified hours; opt-in name-only wall), audit log, separate pages (`/request` `/requests` `/donate` `/hospitals` `/blog/<slug>` `/recognition` `/about` `/contact` `/admin`, nav header, `?request=` alias, trusted external links eRaktKosh/IRCS/Friends2Support/BloodConnect). JSON API designed for future iOS/Android apps.
  State table `app_state_donorconnect`; logical `dc_` table prefix
  documented in the folder README with the real-tables migration path.

## Accounts / infrastructure (all free)

- Gmail: sagacious.projects@gmail.com (recovery = owner's main Gmail).
- GitHub: sagacious-projects (Continue with Google only). Render
  GitHub access limited to this repo.
- Google Cloud project: **"Sagacious Projects"** (`sagacious-projects`)
  — generic for all apps. Billing NOT enabled. Gmail API enabled.
  Consent app "Collecting Polls" published to Production (privacy page
  `collecting-polls/public/privacy.html`). Gateway POCs share **one**
  OAuth Web client for the gateway origin; Collecting Forms keeps its
  own client/origin.
- Render: free web services `collecting-polls` and
  `sagacious-projects`, no payment method. Blueprint in root
  `render.yaml` (build command no-op, start `node server.js`).
  Free tier sleeps when idle (~1 min wake); background jobs (price
  refresh, final-summary emails) only run while awake and catch up on
  wake. Neon free scales to zero, wakes in under a second.

## Repo layout

- `collecting-polls/` — Collecting Forms, own Render service (own README)
- `sagacious-projects/` — gateway + project index (own README)
  - `sagacious-projects/apps/trading-analyst/` — Trading Analyst POC (own README)
  - `sagacious-projects/apps/deals-scanner/` — Deals Scanner POC (own README)
  - `sagacious-projects/apps/donor-connect/` — Donor Connect POC (own README)
- `docs/` — deployment notes and dated setup reports
- `planning/` — TODOs and ideas (`planning/TODO.md`)
- `render.yaml` — Render blueprint for all services

## Adding a new POC

1. New folder `sagacious-projects/apps/<poc-name>/` with app + detailed README (purpose,
   architecture, data sources, env, deploy steps, roadmap,
   testing/draft notice, footer v0.1).
2. Implement the mounting contract above; mount in
   `sagacious-projects/server.js` (`MOUNTS`) + index card. No new
   Render service/OAuth client/database.
3. Update root `README.md` table, `planning/TODO.md`, and this file if
   architecture/rules change.
4. Bump the gateway footer version for the deploy; verify live.

## Workflow

- Commit to `main` with clear messages **only when the owner says to**
  (pushing auto-deploys Render). When told not to commit, leave changes
  in the working tree and say so.
- Before committing: `node --check` every JS file, run the server
  locally and curl key routes (home, mounted app, unauthenticated API
  → 401).
- After deploying: verify live footer version + endpoints (rule 5).

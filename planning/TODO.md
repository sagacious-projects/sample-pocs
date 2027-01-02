# TODO

## Testing accounts + test suite (added 2027-01-01, for later)

- [ ] Create **2 dedicated Gmail test accounts** for testing all future
      POCs/projects (e.g. a "creator/admin" tester and a "friend/voter"
      tester), so testing never uses personal accounts.
  - Record only the email addresses here once created — never passwords.
  - Recovery email should be sagacious.projects@gmail.com.
- [ ] Build a **test suite** for collecting-polls (and reuse the pattern
      for future POCs):
  - Unit/API tests that run locally with zero dependencies if possible
    (Node's built-in test runner).
  - End-to-end checks using the 2 test Gmail accounts: sign in, create
    poll, vote as second user, verify response email arrives.
  - Smoke test for the live Render URL (home page, /api/config,
    privacy page).
- [ ] Decide how test credentials are stored for CI/local runs
      (secret env vars only, never committed).

## Collecting Polls

- [ ] Friend testing with 3-4 friends via
      https://collecting-polls.onrender.com
- [ ] Remove the red sample/testing banner after friend testing.
- [ ] Verify response email end-to-end (create poll -> vote -> email).

## General

- [ ] Keep everything free; never enable billing/paid services without
      the owner's explicit approval.
- [ ] New POCs: folder under `sagacious-projects/apps/` + README,
      mounted in the gateway (no new Render service/OAuth client).

## Voter identity (added 2027-01-01)

- [x] Creator cannot vote on own poll; share link per poll (`/?poll=<id>`)
- [x] Creator chooses at poll creation: open (anonymous / manual email /
      Google) or Google-verified sign-in mandatory
- [x] Voter name/email + verified flag in response email and CSV export
- [ ] **Facebook login** for poll takers (later): Facebook app in Meta
      developers, "Continue with Facebook" alongside Google, same
      verified-identity handling as Google mode.

## Forms as assignments (added 2027-01-01)

- [x] Checkbox questions (multiple answers) — useful for student assignments
- [x] Rich text formatting for long answers (bold/italic/underline/lists/links); more formatting in questions and answers (bold, lists, links,
      maybe images/code) — plain text for now, add formatting editor later

## Security / storage (added 2027-01-01)

- [x] Move from JSON file to Neon Postgres (free, encrypted at rest) with encryption at rest +
      backups, if Collecting Polls grows beyond POC/testing
      (today: HTTPS in transit, httpOnly session cookie, verified Google
      tokens, sanitized rich text; answers at rest are plain JSON on the
      free server, durable copy is the response email to the creator)

## Improvements suggested 2027-01-01 (security done same day)

- [x] Rate limiting, security headers/CSP, Secure session cookie,
      creator-only poll CSV export
- [ ] Weekly backup export (email) as extra insurance
- [ ] QR code for share links; WhatsApp share button
- [ ] Optional confirmation email to voter/filler
- [ ] Duplicate poll/form button; close-early / extend end date
- [ ] Search + sort on My polls/forms

- [ ] Merge polls into forms (agreed 2027-01-01, after email fix): one Form model, "Quick poll" preset = 1 radio question with live % bars, migrate existing polls/votes, old ?poll= links redirect, keep site name "Collecting Polls" unchanged.
- [ ] Groups (agreed concept 2027-01-01): creator-managed groups (HR->developers/employees, teacher->students), CSV upload (name,email) + manual add, select 1+ groups when creating form instead of emails; invited list per form, track who responded/pending, reminder email to pending, restrict form to invited emails (Google sign-in match) as option.
- [ ] Launch plan (2027-01-01): user testing with friends/family, then launch + market on Reddit, LinkedIn, X.
- [ ] Public polls: admin-created public opinion forms (elections, cricket etc.), discoverable via button from homepage, not cluttering landing.

## Sagacious Projects gateway + Trading Analyst (added 2027-01-01)

- [ ] Deploy `sagacious-projects` gateway (Render free, rootDir
      `sagacious-projects`, apps in `sagacious-projects/apps/`) to get
      its URL; verify the mounted apps respond.
- [ ] Create ONE OAuth Web client for the gateway in the generic
      "Sagacious Projects" Google Cloud project (display name
      "Sagacious Projects"); authorised origins = gateway URL +
      localhost:3000; Client ID into Render env `GOOGLE_CLIENT_ID`
      (copy exactly from console, verify sign-in end-to-end).
- [ ] Create Neon Postgres (free) for the gateway; `DATABASE_URL`
      secret env only. Trading state table: `app_state_trading`.
- [ ] Verify live: `/`, `/trading-analyst/`, Google sign-in, create
      group, add stock, price refresh. Collecting Forms stays on its
      own service/URL, unchanged.
- [ ] Future POCs: mount under gateway paths; move to own service/URL
      only if/when one graduates.

## Deals Scanner (added 2027-01-01)

- [ ] Verify live after deploy: `/deals-scanner/` (footer v0.1), gateway
      footer bump, `/api/deals`, `/api/logs`, `/api/portals`.
- [ ] Scheduled Muse ingest from the local FirstClub scanner
      (`POST /api/ingest`) so price history builds daily; consider
      `INGEST_TOKEN` env on the gateway service.
- [ ] More portals (Flipkart/Amazon/BigBasket/Zepto) when a free,
      credential-free data source exists; flip `enabled` in `PORTALS`.
- [ ] Per-user watchlists/alerts and history sparklines (see folder README).

## Donor Connect (added 2027-01-02)

- [ ] Verify live after deploy: `/donor-connect/` (footer v0.1), gateway
      footer v0.10, Google sign-in, donor registration, request ->
      admin approval -> donor response -> fulfilment, phone privacy.
- [ ] Verify seeded Hyderabad hospital/blood-bank phone numbers; import
      official datasets (CSV) per city.
- [ ] Notifications to compatible nearby donors on approval.
- [ ] Real `dc_*` tables + bearer auth when iOS/Android apps start
      (migration path in folder README).

## Observability (decided 2027-01-02)

- [x] Standard for all apps: `/api/logs`, `/api/metrics`, `/api/health`
      via shared observability module; **Grafana Cloud Free only**
      (10k series, 50GB logs, 3 users, 14-day retention) for
      dashboard/log search/alerts. Owner creates account, token in
      Render secret env only.
- [ ] Later, if needed: UptimeRobot (uptime; careful - 5-min pings
      keep Render awake and burn free hours), Sentry (error tracking,
      5k errors/month free), Axiom (log search, 30-day retention),
      Better Stack (status page), New Relic. OpenTelemetry naming so
      switching stays easy.
- [ ] **MCP server for every app** (added 2027-01-02): expose each
      app's data/actions as MCP tools (Collecting Forms, Trading
      Analyst, Deals Scanner, Donor Connect + future apps) so AI
      assistants can query/act; auth + per-user scoping, read-only
      first, writes only with explicit user approval.
- Thumbnails for Deals Scanner: considered 2027-01-02, decided NOT to
  include (scan data has no image URL; hotlink/cache not worth it).
- [ ] Future exploration: FirstClub product deep-link URL format
      (share a product from the app once, derive per-FSN pattern,
      link deal rows to product). Not needed now (2027-01-02).

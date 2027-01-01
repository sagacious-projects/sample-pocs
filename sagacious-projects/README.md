# Sagacious Projects gateway (POC v0.1)

Sample/testing — data may reset. One zero-dependency Node service that
serves newer POCs under paths, so they share a single Render service,
Google OAuth origin/client and Neon database (separate state table per
app). Collecting Forms keeps its own service/URL
(https://collecting-polls.onrender.com) and is only linked from the index.

```
https://sagacious-projects.onrender.com/                 project index
https://sagacious-projects.onrender.com/trading-analyst  Trading Analyst
https://sagacious-projects.onrender.com/<future-poc>     future POCs
```

## How it works

- `server.js` serves the index (`public/`) at `/` and mounts each POC
  from `MOUNTS` (prefix → app module). `/trading-analyst` redirects to
  `/trading-analyst/` so the app's relative asset links resolve.
- Mounted apps export `handle(req, res, basePath)` + `init()` and still
  run standalone. The gateway calls every app's `init()` (DB load,
  background refreshers) before listening; a mount error returns 500
  without taking the gateway down.
- Security headers/CSP on gateway responses; mounted apps set their
  own. Unknown paths and traversal attempts return 404.

## Adding a POC

1. Build it in its own folder with the mounting contract: exported
   `handle`/`init`, prefix-aware frontend fetches, cookie `Path`
   scoped to the base path, distinct Neon state table
   (`app_state_<poc>`), footer version starting v0.1, detailed README.
2. Add one entry to `MOUNTS` in `server.js` and a card on the index
   page (`public/index.html`).
3. No new Render service, OAuth client or database needed. Update root
   README table + `planning/TODO.md`; bump the gateway footer version
   for the deploy and verify live.

If a POC graduates, move it to its own service/URL and redirect its
gateway path.

## Run locally

```sh
cd sagacious-projects
GOOGLE_CLIENT_ID=<client id> node server.js   # http://localhost:3000
```

Zero dependencies, Node >= 18. Without `DATABASE_URL`, mounted apps
use their local JSON files. With `DATABASE_URL` (Neon Postgres free
tier), each app writes its own state table (trading-analyst:
`app_state_trading`, override `STATE_TABLE`).

## Env vars

See `.env.example`. No secrets in repo — Render secret env only.

| Var | Notes |
|---|---|
| `GOOGLE_CLIENT_ID` | Shared gateway OAuth client ID (public; copy exactly from console). |
| `DATABASE_URL` | Neon connection string (secret). |
| `STATE_TABLE` | Optional trading-analyst table override. |
| `PORT` | Default 3000; Render sets it. |

## Deploy (free tier only)

Render free web service `sagacious-projects` (entry in root
`render.yaml`): root directory `sagacious-projects`, build command
no-op, start `node server.js`, env `GOOGLE_CLIENT_ID` + `DATABASE_URL`
(secret, sync:false). Auto-deploys on push to `main`. Before/at first
deploy:

1. Deploy once to get the URL (expected
   `https://sagacious-projects.onrender.com`). **Verify in Render logs
   that sibling app folders (`../trading-analyst`) are present in the
   build** and mounts respond; if Render excludes files outside
   rootDir, the mount strategy must change before relying on it.
2. In the generic "Sagacious Projects" Google Cloud project (billing
   NOT enabled), create **one** OAuth Web client for the gateway
   (display name e.g. "Sagacious Projects"), authorised JavaScript
   origins: gateway URL + `http://localhost:3000`. Copy the Client ID
   exactly into Render env; verify Google sign-in end-to-end on a
   mounted app. Future gateway POCs reuse this origin/client.
3. Create a Neon Postgres (free) database; connection string only in
   Render secret env.
4. Bump footer version every deploy (v0.1 → v0.2 …); verify live
   footer, `/`, each mounted app, and unauthenticated APIs → 401.

Render free sleeps when idle (~1 min wake); mounted apps' background
jobs only run while awake and catch up on wake. Neon free scales to
zero and wakes in under a second. Acceptable for POCs.

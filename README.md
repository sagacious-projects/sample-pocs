# Sample POCs

A public collection of small trial / proof-of-concept applications by
**Sagacious Projects** (sagacious.projects@gmail.com). Each POC lives in
its own folder, is built zero-dependency (plain Node, no frameworks),
and runs only on free tiers.

> ⚠️ **Testing / draft applications.** Everything here is experimental.
> Do not rely on these for real/production data. Apps keep a visible
> testing/draft notice until the owner says testing is done.

## Architecture: one gateway for newer POCs

Newer POCs are served under paths on a single gateway service, so they
share one Render service, one Google OAuth origin/client and one Neon
database (separate state table per app):

```
https://sagacious-projects.onrender.com/                 project index
https://sagacious-projects.onrender.com/trading-analyst  Trading Analyst
https://sagacious-projects.onrender.com/deals-scanner    Deals Scanner
https://sagacious-projects.onrender.com/donor-connect    Donor Connect
https://sagacious-projects.onrender.com/<future-poc>     future POCs
```

- The gateway (`sagacious-projects/`) mounts each POC in
  `sagacious-projects/apps/<poc>/` via its exported
  `handle(req, res, basePath)` + `init()`; POCs still run standalone.
- **Collecting Forms** predates the gateway and keeps its own service
  and URL — https://collecting-polls.onrender.com — unchanged; the
  gateway index only links to it.
- If a POC graduates, it can move to its own service/URL later; the
  gateway path can then redirect.

## POCs

| Folder | App | Where it runs |
|---|---|---|
| [collecting-polls](collecting-polls/) | **Collecting Forms** — forms, surveys, quick polls, groups, invitations/reminders, email summaries | Own service: collecting-polls.onrender.com (footer **v1.2**) |
| [sagacious-projects](sagacious-projects/) | **Gateway** — project index + mounts newer POCs under paths | sagacious-projects.onrender.com (footer v0.20) |
| [sagacious-projects/apps/deals-scanner](sagacious-projects/apps/deals-scanner/) | **Deals Scanner** — grocery deals judged against stored price history (FirstClub first, public browsing, Google sign-in for expected prices/tracking, JSON API + logs) | `/deals-scanner` via gateway (footer v0.6) |
| [sagacious-projects/apps/donor-connect](sagacious-projects/apps/donor-connect/) | **Donor Connect** — blood donor/request matching by pincode, admin-approved requests, private contacts, required hospital letter photo (admin-verified), community admins (donor-requested, super-approved), fulfilment tracking, blog/about/contact with scam-safety disclaimer everywhere, donor recognition medals + opt-in wall | `/donor-connect` via gateway (footer v0.10) |
| [sagacious-projects/apps/trading-analyst](sagacious-projects/apps/trading-analyst/) | **Trading Analyst** — watchlist groups for Indian (NSE) stocks, prices every 10 min for selected stocks only | `/trading-analyst` via gateway (footer v0.5) |

## Version footer rule

Every app shows its version in the footer on all screens (e.g. `v1.0`).
**Increment it on every deploy** (v1.0 → v1.1 → v1.2 …; major bump only
when the owner decides). This is how we tell at a glance whether a
browser is seeing the latest deploy or a stale/cached/failed one.
After deploying, verify the live footer shows the new version.

## Adding a POC

1. New folder `sagacious-projects/apps/<poc-name>/`: zero-dependency Node app + detailed README
   (purpose, architecture, data sources, env vars, deploy steps,
   testing/draft notice, footer version starting at v0.1).
2. Export `handle(req, res, basePath)` + `init()` from its `server.js`
   (still runnable standalone), make frontend fetches prefix-aware,
   scope session cookies to the base path, and use a distinct Neon
   state table (`app_state_<poc>`).
3. Mount it in `sagacious-projects/server.js` (`MOUNTS`) and add a card
   to the gateway index. No new Render service, OAuth client or
   database needed.
4. Update this README's table, `planning/TODO.md`, and `AGENTS.md` if
   architecture/rules change — in the same commit.

## Deployment

Render free tier, blueprint in root [render.yaml](render.yaml), two
services, both auto-deploy on push to `main`:

| Service | Root dir | Env (secret, Render only) |
|---|---|---|
| `collecting-polls` | `collecting-polls/` | `DATABASE_URL`, `GMAIL_*` (+ public `GOOGLE_CLIENT_ID`) |
| `sagacious-projects` | `sagacious-projects/` | `GOOGLE_CLIENT_ID`, `DATABASE_URL` |

- **Free only.** Never enable billing, add a payment method, or use a
  paid tier without the owner's explicit approval.
- **No secrets in the repo, chat or docs.** Connection strings, client
  secrets and tokens live only in Render secret env. OAuth Client IDs
  are public and may be recorded — copy them exactly from the console.
- Render free sleeps when idle (~1 min wake); Neon free scales to zero
  and wakes in under a second. Background jobs only run while awake.
- **Verify every deploy**: check the live URL, footer version bump,
  home page and key endpoints (e.g. unauthenticated API returns 401).
  A failed deploy leaves the previous version live — the footer tells
  you. See [docs/deployment.md](docs/deployment.md).

## Observability

Every app exposes `GET /api/health`, `/api/metrics` and `/api/logs`
(shared module `sagacious-projects/shared/observability.js`; Collecting
Forms keeps an identical copy). Dashboard, log search and alerts use
**Grafana Cloud Free only**, via env-gated log/metrics push (no env =
no-op). Setup, env vars and dashboard import:
[docs/observability.md](docs/observability.md).

## Docs and planning

- [docs/setup-report-2027-01-01.md](docs/setup-report-2027-01-01.md) —
  detailed record of the original setup (accounts, GitHub, Google
  Cloud, Render, email)
- [planning/TODO.md](planning/TODO.md) — current TODOs and launch plans
- [planning/ideas.md](planning/ideas.md) — future POC ideas
- [AGENTS.md](AGENTS.md) — guidance for AI coding agents
  (Muse / Claude Code / Codex) working in this repo

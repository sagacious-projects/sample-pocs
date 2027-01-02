# Observability standard + Grafana Cloud setup

Owner decision 2027-01-02: **Grafana Cloud Free only** for dashboard,
log search and alerts. Other tools (UptimeRobot, Sentry, Axiom, Better
Stack, New Relic) are deferred in `planning/TODO.md`.

## Standard for every app (current + future)

Shared zero-dependency module
`sagacious-projects/shared/observability.js` (Collecting Forms, on its
own Render service, keeps an identical copy at
`collecting-polls/observability.js` — keep the two in sync).

Every app exposes, app-relative:

- `GET /api/health` — `{ok, app, version, uptimeSec, t}`
- `GET /api/metrics` — requests, byStatus, byMethod, errors, signIns,
  events, lastErrorAt, alerts, lastEvents, grafana push status
  (gateway `/api/metrics` + `/api/health` also aggregate mounted apps)
- `GET /api/logs?level=&event=&limit=` — ring buffer (last 300),
  sanitised: emails masked, phones/bearer tokens/long opaque strings
  redacted. **Never log secrets or PII.**

Apps call `obs.track(req,res)` per request, `obs.event('sign_in', …)`
on Google sign-in, and `obs.event(name, msg)` / `obs.error(…)` for key
business events. Alert thresholds in metrics: 5xx rate >5% (min 20
requests), >10 errors/hour; "down" is poller-side (health unreachable).

In-memory only: counters/logs reset on restart/deploy/sleep wake.
That is fine for POCs; Grafana keeps 14 days once push is configured.

## Grafana push (env-gated, no-op without env)

Logs batch to **Loki** every 15s (or 50 entries); metrics push every
60s using **Influx line protocol** to Grafana Cloud's metrics endpoint
(Prometheus remote-write is protobuf — Influx line protocol is the
simple supported alternative; series appear in Prometheus as e.g.
`sagacious_app_requests{app="deals-scanner"}`,
`sagacious_http_count{app,status}`, `sagacious_event_count{app,event}`).

Env vars (Render secret env only, both services; never in repo/chat):

| Var | Value |
|---|---|
| `GRAFANA_LOKI_URL` | Loki base URL from Grafana Cloud stack, e.g. `https://logs-prod-XXX.grafana.net` |
| `GRAFANA_LOKI_USER` | Loki instance/user ID (numeric) |
| `GRAFANA_PROM_URL` | Metrics base URL, e.g. `https://influx-prod-XXX.grafana.net` (code appends `/api/v1/push/influx/write`) |
| `GRAFANA_PROM_USER` | Metrics instance/user ID (numeric) |
| `GRAFANA_TOKEN` | One access-policy token with `logs:write` + `metrics:write` (or split `GRAFANA_LOKI_TOKEN` / `GRAFANA_PROM_TOKEN`) |

Free-tier limits (checked 2027-01-02): 10,000 metric series, 50 GB
logs/month, 3 users, 14-day retention, no card. Our POCs use a tiny
fraction. Render free sleeps when idle, so charts will have gaps and
pushes only happen while awake — expected, not an outage by itself.

## One-time setup (owner)

1. Sign up free at grafana.com with sagacious.projects@gmail.com
   (no payment method; stop if a card is demanded).
2. In the stack, note the Loki and Prometheus/Influx endpoint URLs
   and numeric instance IDs (stack details / "Send data" pages).
3. Create an **Access Policy** (Administration → Access policies)
   with scopes `logs:write` and `metrics:write`, then a token.
4. In Render, add the five env vars above to **both** services
   (`collecting-polls`, `sagacious-projects`) as secret env.
   Redeploy/restart picks them up; verify `GET /api/metrics` shows
   `grafana.configured: true` and `pushes` increasing, `failures: 0`.
5. Import dashboard: Grafana → Dashboards → Import → upload
   `docs/grafana-dashboard.json`, pick the Prometheus and Loki
   data sources when prompted.
6. Optional alerts in Grafana: error counter increasing, or no data
   from an app for X hours (mind Render sleep gaps).

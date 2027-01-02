// Standard observability for Sagacious Projects POCs (see AGENTS.md).
// Ring-buffer logs + counters, exposed as GET /api/logs, /api/metrics,
// /api/health on every app. Zero dependencies, in-memory only (resets on
// restart/deploy — fine for POCs; a cron polls metrics for alerts).
// NEVER log secrets/PII: messages are sanitised (emails masked, phones,
// bearer tokens and long opaque strings redacted) before storing.
'use strict';

const LEVELS = ['debug', 'info', 'warn', 'error'];

function sanitize(msg) {
  return String(msg == null ? '' : msg)
    .replace(/[\w.+-]+@([\w-]+\.[\w.]+)/g, (m, d) => m[0] + '***@' + d)
    .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\b(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, '[phone]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted]')
    .slice(0, 500);
}

function createObservability(app, opts = {}) {
  const max = opts.max || 300;
  const version = opts.version || null;
  const startedAt = Date.now();
  const logs = [];            // [{t, app, level, event, msg}]
  const counters = { requests: 0, errors: 0, signIns: 0,
    byStatus: {}, byMethod: {}, events: {} };
  let lastErrorAt = null;
  const errorTimes = [];      // epoch ms, for last-hour rate
  // ---- Grafana Cloud push (env-gated; absent env = no-op) ----
  const env = opts.env || process.env;
  const fetchFn = opts.fetch || (typeof fetch === 'function' ? fetch : null);
  const grafana = {
    lokiUrl: env.GRAFANA_LOKI_URL || '', lokiUser: env.GRAFANA_LOKI_USER || '',
    promUrl: env.GRAFANA_PROM_URL || '', promUser: env.GRAFANA_PROM_USER || '',
    lokiToken: env.GRAFANA_LOKI_TOKEN || env.GRAFANA_TOKEN || '',
    promToken: env.GRAFANA_PROM_TOKEN || env.GRAFANA_TOKEN || '',
    queuedLogs: [], lastPushAt: null, lastMetricsAt: null,
    lastError: null, pushes: 0, failures: 0,
  };
  grafana.loki = !!(grafana.lokiUrl && grafana.lokiUser && grafana.lokiToken && fetchFn);
  grafana.metricsPush = !!(grafana.promUrl && grafana.promUser && grafana.promToken && fetchFn);
  const basic = (u, tok) => 'Basic ' + Buffer.from(u + ':' + tok).toString('base64');
  const joinUrl = (base, suffix) => base.replace(/\/+$/, '').endsWith(suffix)
    ? base.replace(/\/+$/, '') : base.replace(/\/+$/, '') + suffix;
  async function pushLogs() {
    if (!grafana.loki || !grafana.queuedLogs.length) return false;
    const batch = grafana.queuedLogs.splice(0, 200);
    // Group by level+event stream labels (low cardinality only).
    const streams = {};
    for (const e of batch) {
      const key = e.level + '|' + (e.event || '');
      (streams[key] ||= { stream: { app, level: e.level,
        ...(e.event ? { event: e.event } : {}), service_name: app }, values: [] })
        .values.push([String(Date.parse(e.t) * 1e6), e.msg]);
    }
    try {
      const r = await fetchFn(joinUrl(grafana.lokiUrl, '/loki/api/v1/push'), {
        method: 'POST', headers: { 'Content-Type': 'application/json',
          Authorization: basic(grafana.lokiUser, grafana.lokiToken) },
        body: JSON.stringify({ streams: Object.values(streams) }) });
      if (!r.ok) throw new Error('loki HTTP ' + r.status);
      grafana.lastPushAt = new Date().toISOString(); grafana.pushes++;
      return true;
    } catch (e) { // drop batch (ring buffer still has it); never recurse
      grafana.failures++; grafana.lastError = sanitize(e.message);
      console.error(`[${app}] grafana loki push failed: ${grafana.lastError}`);
      return false;
    }
  }
  const escTag = s => String(s).replace(/([,= ])/g, '\\$1');
  function metricsLines() {
    const ts = Date.now() * 1e6;
    const tags = `app=${escTag(app)}` + (version ? `,version=${escTag(version)}` : '');
    const lines = [`sagacious_app,${tags} requests=${counters.requests}i,errors=${counters.errors}i,`
      + `sign_ins=${counters.signIns}i,uptime_sec=${Math.floor((Date.now() - startedAt) / 1000)}i ${ts}`];
    for (const [cls, n] of Object.entries(counters.byStatus))
      lines.push(`sagacious_http,${tags},status=${escTag(cls)} count=${n}i ${ts}`);
    for (const [name, n] of Object.entries(counters.events))
      lines.push(`sagacious_event,${tags},event=${escTag(name)} count=${n}i ${ts}`);
    return lines.join('\n');
  }
  async function pushMetrics() {
    if (!grafana.metricsPush) return false;
    try {
      const r = await fetchFn(joinUrl(grafana.promUrl, '/api/v1/push/influx/write'), {
        method: 'POST', headers: { 'Content-Type': 'text/plain',
          Authorization: basic(grafana.promUser, grafana.promToken) },
        body: metricsLines() });
      if (!r.ok) throw new Error('metrics HTTP ' + r.status);
      grafana.lastMetricsAt = new Date().toISOString(); grafana.pushes++;
      return true;
    } catch (e) {
      grafana.failures++; grafana.lastError = sanitize(e.message);
      console.error(`[${app}] grafana metrics push failed: ${grafana.lastError}`);
      return false;
    }
  }
  async function flushGrafana() { const a = await pushLogs(); const b = await pushMetrics(); return a || b; }
  if (grafana.loki || grafana.metricsPush) {
    const t1 = setInterval(() => { pushLogs(); }, opts.logFlushMs || 15000);
    const t2 = setInterval(() => { pushMetrics(); }, opts.metricsFlushMs || 60000);
    if (t1.unref) t1.unref(); if (t2.unref) t2.unref();
  }
  function grafanaStatus() { // never expose URLs' credentials or tokens
    return { configured: grafana.loki || grafana.metricsPush,
      loki: grafana.loki, metrics: grafana.metricsPush,
      queuedLogs: grafana.queuedLogs.length, pushes: grafana.pushes,
      failures: grafana.failures, lastPushAt: grafana.lastPushAt,
      lastMetricsAt: grafana.lastMetricsAt, lastError: grafana.lastError };
  }

  function log(level, msg, event) {
    if (!LEVELS.includes(level)) level = 'info';
    const entry = { t: new Date().toISOString(), app, level,
      event: event || null, msg: sanitize(msg) };
    logs.push(entry);
    if (logs.length > max) logs.splice(0, logs.length - max);
    if (level === 'error') {
      counters.errors++; lastErrorAt = entry.t;
      errorTimes.push(Date.now());
      if (errorTimes.length > 500) errorTimes.shift();
    }
    if (event) counters.events[event] = (counters.events[event] || 0) + 1;
    if (grafana.loki) { grafana.queuedLogs.push(entry);
      if (grafana.queuedLogs.length > 1000) grafana.queuedLogs.splice(0, grafana.queuedLogs.length - 1000);
      if (grafana.queuedLogs.length >= 50) pushLogs(); }
    console.log(`[${app}] ${level}: ${entry.msg}`);
    return entry;
  }
  // Key business event: counted in metrics + logged at info.
  function event(name, msg) {
    if (name === 'sign_in') counters.signIns++;
    return log('info', msg || name, name);
  }
  // Count every HTTP request + status class when the response finishes.
  function track(req, res) {
    counters.requests++;
    counters.byMethod[req.method] = (counters.byMethod[req.method] || 0) + 1;
    res.once('finish', () => {
      const cls = Math.floor(res.statusCode / 100) + 'xx';
      counters.byStatus[cls] = (counters.byStatus[cls] || 0) + 1;
      if (res.statusCode >= 500 && !res._obsErrorCounted) {
        res._obsErrorCounted = true;
        log('error', `${req.method} ${String(req.url).split('?')[0]} -> ${res.statusCode}`, 'http_5xx');
      }
    });
  }
  function alerts() {
    const hourAgo = Date.now() - 3600e3;
    const errorsLastHour = errorTimes.filter(t => t > hourAgo).length;
    const errorRate = counters.requests
      ? +((counters.byStatus['5xx'] || 0) / counters.requests).toFixed(4) : 0;
    return [
      { name: 'error_rate', ok: !(counters.requests >= 20 && errorRate > 0.05),
        value: errorRate, threshold: '>0.05 of requests (min 20) = alert' },
      { name: 'errors_last_hour', ok: errorsLastHour <= 10,
        value: errorsLastHour, threshold: '>10 errors/hour = alert' },
      { name: 'down', ok: true, value: 'responding',
        threshold: 'health/metrics unreachable or non-200 = alert (poller-side)' },
    ];
  }
  function metrics(extra) {
    const a = alerts();
    return { app, version, status: a.every(x => x.ok) ? 'ok' : 'degraded',
      startedAt: new Date(startedAt).toISOString(),
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      requests: counters.requests, byStatus: counters.byStatus,
      byMethod: counters.byMethod, errors: counters.errors,
      signIns: counters.signIns, events: counters.events,
      lastErrorAt, alerts: a, grafana: grafanaStatus(),
      lastEvents: logs.filter(l => l.level !== 'debug').slice(-10),
      ...(extra ? { extra } : {}) };
  }
  function health() {
    const a = alerts();
    return { ok: a.every(x => x.ok), app, version,
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      t: new Date().toISOString() };
  }
  // Serve the standard endpoints. pathname is app-relative (base stripped).
  // send(res, code, body) is the app's JSON sender. Returns true if handled.
  function handleApi(req, res, pathname, send, extra) {
    if (req.method !== 'GET') return false;
    if (pathname === '/api/health') { send(res, 200, health()); return true; }
    if (pathname === '/api/metrics') { send(res, 200, metrics(extra)); return true; }
    if (pathname === '/api/logs') {
      let q = {}; try { q = Object.fromEntries(new URL(req.url, 'http://x').searchParams); } catch {}
      const limit = Math.min(Math.max(parseInt(q.limit, 10) || 100, 1), max);
      let rows = logs;
      if (q.level && LEVELS.includes(q.level)) rows = rows.filter(l => l.level === q.level);
      if (q.event) rows = rows.filter(l => l.event === q.event);
      send(res, 200, { app, count: rows.length, logs: rows.slice(-limit) });
      return true;
    }
    return false;
  }
  return { app, log, event, track, metrics, health, handleApi, sanitize, flushGrafana, grafanaStatus,
    info: (m, e) => log('info', m, e), warn: (m, e) => log('warn', m, e),
    error: (m, e) => log('error', m, e) };
}

module.exports = { createObservability, sanitize };

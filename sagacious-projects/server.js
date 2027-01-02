// Sagacious Projects — gateway for sample POCs, zero-dependency Node.
// Serves a minimal project index at / and mounts newer POCs under paths
// (e.g. /trading-analyst) so they share one Render service, one Google
// OAuth origin and one Neon database (separate state table per app).
// Collecting Forms keeps its own service/URL and is only linked from here.
const http = require('http');
const fs = require('fs');
const path = require('path');
const obs = require('./shared/observability').createObservability('gateway', { version: 'v0.21' });

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

// Mounted POCs: path prefix -> app module exporting handle(req,res,basePath)
// and init(). Add future POCs here.
const tradingAnalyst = require('./apps/trading-analyst/server.js');
const dealsScanner = require('./apps/deals-scanner/server.js');
const donorConnect = require('./apps/donor-connect/server.js');
const MOUNTS = [
  { prefix: '/trading-analyst', app: tradingAnalyst },
  { prefix: '/deals-scanner', app: dealsScanner },
  { prefix: '/donor-connect', app: donorConnect },
];

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; " +
    "style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; connect-src 'self'",
};
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, ...SEC_HEADERS });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

const server = http.createServer(async (req, res) => {
  obs.track(req, res);
  const url = new URL(req.url, `http://${req.headers.host}`);

  for (const { prefix, app } of MOUNTS) {
    if (url.pathname === prefix) {
      // Trailing slash so the app's relative asset links resolve under it.
      res.writeHead(302, { Location: prefix + '/' + url.search, ...SEC_HEADERS });
      return res.end();
    }
    if (url.pathname.startsWith(prefix + '/')) {
      try { return await app.handle(req, res, prefix); }
      catch (e) {
        obs.error(`Mounted app error ${prefix}: ${e.message}`, 'mount_error');
        if (!res.headersSent) return send(res, 500, { error: 'Internal error' });
        return res.end();
      }
    }
  }

  // Standard observability: gateway + aggregate of mounted apps.
  if (url.pathname === '/api/metrics' && req.method === 'GET') {
    const apps = {};
    for (const { prefix, app } of MOUNTS) if (app.obs) apps[prefix.slice(1)] = app.obs.metrics();
    return send(res, 200, { ...obs.metrics(), apps });
  }
  if (url.pathname === '/api/health' && req.method === 'GET') {
    const apps = {};
    for (const { prefix, app } of MOUNTS) if (app.obs) apps[prefix.slice(1)] = app.obs.health();
    return send(res, 200, { ...obs.health(), apps });
  }
  if (obs.handleApi(req, res, url.pathname, send)) return;

  // Gateway's own static files (index page).
  const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const filePath = path.join(PUBLIC_DIR, path.normalize(file));
  if (!filePath.startsWith(PUBLIC_DIR) || !MIME[path.extname(filePath)])
    return send(res, 404, { error: 'Not found' });
  fs.readFile(filePath, (err, content) => {
    if (err) return send(res, 404, { error: 'Not found' });
    send(res, 200, content, MIME[path.extname(filePath)]);
  });
});

// Initialise mounted apps (DB load, background refreshers), then listen.
Promise.all(MOUNTS.map(({ app }) => app.init()))
  .catch(e => console.error('Mounted app init failed:', e.message))
  .finally(() => {
    server.listen(PORT, () =>
      console.log(`Sagacious Projects gateway on http://localhost:${PORT}`));
  });

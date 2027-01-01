// Deals Scanner — zero-dependency Node server.
// Scans grocery portals (FirstClub first) for genuine deals: price history
// is stored so a "discount" can be judged against what the item usually
// costs, not just its (often inflated) MRP. No user login. JSON API is
// designed for an AI assistant to filter per-user; logs are exposed in the
// UI and via API so analysis needs no server access.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const DATABASE_URL = process.env.DATABASE_URL || '';
// Distinct state table so this app can share the gateway Neon database.
const STATE_TABLE = /^[a-z_][a-z0-9_]*$/.test(process.env.DEALS_STATE_TABLE || '')
  ? process.env.DEALS_STATE_TABLE : 'app_state_deals';
const DATA_FILE = path.join(__dirname, 'data', 'deals.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SCAN_INTERVAL_MS = 6 * 60 * 60 * 1000;
const SCAN_STALE_MS = 6 * 60 * 60 * 1000;
const LOG_MAX = 300;
const HISTORY_MAX = 200; // points kept per product
const INGEST_TOKEN = process.env.INGEST_TOKEN || ''; // optional; unset = open (POC)

const PORTALS = [
  { id: 'firstclub', name: 'FirstClub', enabled: true },
  { id: 'flipkart', name: 'Flipkart', enabled: false },
  { id: 'amazon', name: 'Amazon', enabled: false },
  { id: 'bigbasket', name: 'BigBasket', enabled: false },
  { id: 'zepto', name: 'Zepto', enabled: false },
];

// Search terms used for a FirstClub catalog scan (mirrors the Muse scanner).
const SEARCH_TERMS = ['rice','atta','dal','oil','milk','curd','paneer','egg',
  'banana','apple','tomato','onion','potato','vegetable','fruit','snack',
  'chips','biscuit','cookie','chocolate','ice cream','dry fruits','almond',
  'cashew','walnut','dates','spices','masala','coffee','tea','bread',
  'batter','honey','sugar','salt','flour','oats','muesli','protein','juice',
  'detergent','tissue','cleaner','soap','shampoo','ketchup','jam','butter',
  'cheese','sweets','namkeen','millet','quinoa','seeds','peanut butter',
  'tofu','sprouts','lemon','ginger','garlic','coriander','mint','carrot',
  'beans','peas','mango','grapes','pomegranate','papaya','coconut','pickle',
  'papad','noodles','pasta','soup','health mix','kids','baby'];

function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return {}; }
}
let db = load();
function ensureShape() {
  db.products ||= {};  // fsn -> {fsn,portal,brand,name,qty,cat,mrp,price,off,stock,updatedAt}
  db.history ||= {};   // fsn -> [{t,price,off,mrp}]
  db.logs ||= [];      // [{t,level,msg}] ring buffer
  db.lastScanAt ||= null;
  db.lastScanSource ||= null;
}
ensureShape();

function log(level, msg) {
  const entry = { t: new Date().toISOString(), level, msg: String(msg) };
  db.logs.push(entry);
  if (db.logs.length > LOG_MAX) db.logs = db.logs.slice(-LOG_MAX);
  console.log(`[deals] ${level}: ${entry.msg}`);
  return entry;
}

// Persistent storage: Neon Postgres (free) via HTTP SQL API when
// DATABASE_URL is set; JSON file locally otherwise. Whole state as one
// JSONB row, same pattern as the other gateway POCs.
async function neonQuery(query, params = []) {
  const host = new URL(DATABASE_URL).host;
  const r = await fetch(`https://${host}/sql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': DATABASE_URL },
    body: JSON.stringify({ query, params }),
  });
  if (!r.ok) throw new Error('Neon query failed ' + r.status + ' ' + await r.text());
  return r.json();
}
let saveTimer = null;
function save() {
  if (DATABASE_URL) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      neonQuery(`INSERT INTO ${STATE_TABLE} (id, data) VALUES (1, $1::jsonb) ` +
        'ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data', [JSON.stringify(db)])
        .catch(e => console.error('DB save failed:', e.message));
    }, 150);
    return;
  }
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(db));
}
async function initDb() {
  if (!DATABASE_URL) {
    console.log('Storage: local JSON file,', Object.keys(db.products).length, 'products');
    return;
  }
  await neonQuery(`CREATE TABLE IF NOT EXISTS ${STATE_TABLE} (id int PRIMARY KEY, data jsonb NOT NULL)`);
  const res = await neonQuery(`SELECT data FROM ${STATE_TABLE} WHERE id = 1`);
  const row = res.rows?.[0];
  if (row?.data) { db = row.data; ensureShape(); }
  console.log('Storage: Neon Postgres,', Object.keys(db.products).length, 'products loaded');
}

// ---- Deal analysis ----
// Judged against stored history, not MRP: thresholdPrice is the level at
// or below which the item actually makes sense to buy.
function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const r2 = n => Math.round(n * 100) / 100;
function analyse(p) {
  const hist = db.history[p.fsn] || [];
  const prices = hist.map(h => h.price).filter(n => n > 0);
  const off = p.mrp > 0 ? Math.round((1 - p.price / p.mrp) * 100) : 0;
  if (!prices.length) {
    return { ...p, off, verdict: off >= 50 ? 'good' : 'ok', inflatedMrp: false,
      thresholdPrice: null, expectedPrice: null, historyPoints: 0,
      historyMin: null, historyMedian: null };
  }
  const min = Math.min(...prices), med = median(prices);
  const thresholdPrice = r2(Math.max(min * 1.05, med * 0.85));
  const expectedPrice = r2(med);
  // MRP far above what anyone actually pays => headline discount is fake.
  const inflatedMrp = p.mrp > med * 1.8;
  let verdict;
  if (p.price <= min * 1.02 && p.price <= med * 0.8) verdict = 'steal';
  else if (inflatedMrp && p.price > thresholdPrice) verdict = 'inflated';
  else if (p.price <= thresholdPrice || p.price <= med * 0.9) verdict = 'good';
  else verdict = 'ok';
  return { ...p, off, verdict, inflatedMrp, thresholdPrice, expectedPrice,
    historyPoints: prices.length, historyMin: r2(min), historyMedian: r2(med) };
}

// ---- Ingest / scan ----
function ingestRows(rows, portal = 'firstclub', source = 'ingest', at = null) {
  const t = at || new Date().toISOString();
  const day = t.slice(0, 10);
  let added = 0, updated = 0, points = 0;
  for (const r of rows || []) {
    const fsn = String(r.fsn || '').trim();
    const price = Number(r.price), mrp = Number(r.mrp);
    if (!fsn || !(price > 0) || !(mrp > 0)) continue;
    const off = r.off != null ? Number(r.off) : Math.round((1 - price / mrp) * 100);
    const existing = db.products[fsn];
    db.products[fsn] = {
      fsn, portal: r.portal || portal,
      brand: String(r.brand || ''), name: String(r.name || ''),
      qty: String(r.qty || ''), cat: String(r.cat || r.category || 'Other'),
      mrp, price, off, stock: r.stock !== false, updatedAt: t,
    };
    if (existing) updated++; else added++;
    const hist = db.history[fsn] ||= [];
    const last = hist[hist.length - 1];
    // Append on price change, or once a day so history shows stability too.
    if (!last || last.price !== price || last.t.slice(0, 10) !== day) {
      hist.push({ t, price, off, mrp });
      if (hist.length > HISTORY_MAX) db.history[fsn] = hist.slice(-HISTORY_MAX);
      points++;
    }
  }
  db.lastScanAt = t; db.lastScanSource = source;
  log('info', `ingest (${source}): ${added} new, ${updated} updated, ` +
    `${points} history points, ${Object.keys(db.products).length} products total`);
  save();
  return { added, updated, points, total: Object.keys(db.products).length, at: t };
}

function walk(o, fn) {
  if (Array.isArray(o)) o.forEach(v => walk(v, fn));
  else if (o && typeof o === 'object') { fn(o); Object.values(o).forEach(v => walk(v, fn)); }
}
// FirstClub search needs a logged-in session (verified: guest search returns
// 401 "Valid session required"), and this POC holds no user credentials.
// So a server-side scan tries the public endpoint, logs the limitation, and
// real data arrives via POST /api/ingest from the Muse scanner (which runs
// with the owner's session locally). If FirstClub ever opens guest search,
// this starts working unchanged.
async function scanFirstClub() {
  const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json',
    'Source': 'demand_app', 'App-Version': '264457', 'User-Agent': 'deals-scanner/0.1' };
  const products = {};
  let failures = 0;
  for (const term of SEARCH_TERMS) {
    try {
      const r = await fetch('https://prod-ultra.firstclub.tech/api/v5/search-products', {
        method: 'POST', headers,
        body: JSON.stringify({
          userContext: { userId: '', address: { addressId: 'LOCID25052000167' },
            warehouseId: 'FCHBLRSJR01' },
          query: term, layoutId: '1c90eba5-eb9b-4aeb-89cc-4acb72990768',
          enableOOS: true, verticalType: 'GROCERY', purchaseType: 'ONCE' }),
      });
      if (!r.ok) { failures++; if (failures === 1) log('warn',
        `FirstClub search HTTP ${r.status} (guest search needs a session; ` +
        'use POST /api/ingest from the Muse scanner)'); continue; }
      walk(await r.json(), d => {
        if (d.fsn && d.displayName && d.price && typeof d.price === 'object') {
          const mrp = d.price.mrp;
          const price = d.price.oneTimePrice?.nonMemberPrice;
          if (mrp && price != null) products[d.fsn] = {
            fsn: d.fsn, brand: d.brand?.name || '', name: d.displayName,
            qty: d.quantity || '', cat: d.category?.name || 'Other',
            mrp, price, stock: d.inventory?.inStock !== false };
        }
      });
    } catch (e) { failures++; }
  }
  const rows = Object.values(products);
  if (!rows.length) {
    log('warn', `scan: no products fetched (${failures}/${SEARCH_TERMS.length} searches failed); ` +
      'keeping existing data');
    save();
    return { ok: false, fetched: 0, failures };
  }
  const res = ingestRows(rows, 'firstclub', 'scan');
  return { ok: true, fetched: rows.length, failures, ...res };
}
let scanning = null;
function scan() {
  if (!scanning) scanning = scanFirstClub()
    .catch(e => { log('error', 'scan failed: ' + e.message); return { ok: false, error: e.message }; })
    .finally(() => { scanning = null; });
  return scanning;
}

// ---- HTTP ----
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
function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length;
      if (size > limit) { reject(new Error('Body too large')); req.destroy(); }
      else chunks.push(c); });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}
// Simple POST rate limit (ingest/scan are the only writes).
const postHits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const hits = (postHits.get(ip) || []).filter(t => now - t < 60000);
  hits.push(now); postHits.set(ip, hits);
  return hits.length > 30;
}

function dealsQuery(url) {
  const portal = url.searchParams.get('portal') || 'firstclub';
  const category = (url.searchParams.get('category') || '').toLowerCase();
  const minOff = Number(url.searchParams.get('minOff') || 0);
  const verdict = url.searchParams.get('verdict') || '';
  const q = (url.searchParams.get('q') || '').toLowerCase();
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 200), 1), 2000);
  const sort = url.searchParams.get('sort') || 'off';
  let rows = Object.values(db.products)
    .filter(p => p.portal === portal && p.stock !== false)
    .map(analyse)
    .filter(p => p.off >= minOff
      && (!category || p.cat.toLowerCase() === category)
      && (!verdict || p.verdict === verdict)
      && (!q || `${p.brand} ${p.name} ${p.cat}`.toLowerCase().includes(q)));
  const rank = { steal: 0, good: 1, ok: 2, inflated: 3 };
  rows.sort(sort === 'verdict'
    ? (a, b) => rank[a.verdict] - rank[b.verdict] || b.off - a.off
    : (a, b) => b.off - a.off);
  const categories = [...new Set(Object.values(db.products)
    .filter(p => p.portal === portal).map(p => p.cat))].sort();
  return { portal, count: rows.length, returned: Math.min(rows.length, limit),
    lastScanAt: db.lastScanAt, lastScanSource: db.lastScanSource,
    categories, deals: rows.slice(0, limit) };
}

async function handle(req, res, basePath = '') {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (basePath && url.pathname.startsWith(basePath))
    url.pathname = url.pathname.slice(basePath.length) || '/';
  const parts = url.pathname.split('/').filter(Boolean);

  if (parts[0] === 'api') {
    try {
      if (req.method === 'POST' && rateLimited(req.socket.remoteAddress || ''))
        return send(res, 429, { error: 'Too many requests' });
      if (parts[1] === 'portals' && req.method === 'GET')
        return send(res, 200, { portals: PORTALS, lastScanAt: db.lastScanAt,
          lastScanSource: db.lastScanSource,
          productCount: Object.keys(db.products).length });
      if (parts[1] === 'deals' && req.method === 'GET')
        return send(res, 200, dealsQuery(url));
      if (parts[1] === 'products' && parts[2] && req.method === 'GET') {
        const fsn = decodeURIComponent(parts[2]);
        const p = db.products[fsn];
        if (!p) return send(res, 404, { error: 'Product not found' });
        return send(res, 200, { product: analyse(p), history: db.history[fsn] || [] });
      }
      if (parts[1] === 'logs' && req.method === 'GET') {
        const limit = Math.min(Number(url.searchParams.get('limit') || 100), LOG_MAX);
        return send(res, 200, { logs: db.logs.slice(-limit).reverse() });
      }
      if (parts[1] === 'scan' && req.method === 'POST') {
        log('info', 'scan requested via API');
        return send(res, 200, await scan());
      }
      if (parts[1] === 'ingest' && req.method === 'POST') {
        if (INGEST_TOKEN && req.headers['x-ingest-token'] !== INGEST_TOKEN)
          return send(res, 401, { error: 'Bad ingest token' });
        const b = await readBody(req);
        const rows = Array.isArray(b) ? b : b.rows;
        if (!Array.isArray(rows)) return send(res, 400, { error: 'Expected {rows:[...]}' });
        return send(res, 200, ingestRows(rows, b.portal || 'firstclub',
          b.source || 'ingest', b.at || null));
      }
      return send(res, 404, { error: 'Not found' });
    } catch (e) {
      log('error', 'api: ' + e.message);
      return send(res, 400, { error: e.message });
    }
  }

  const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const filePath = path.join(PUBLIC_DIR, path.normalize(file));
  if (!filePath.startsWith(PUBLIC_DIR) || !MIME[path.extname(filePath)])
    return send(res, 404, { error: 'Not found' });
  fs.readFile(filePath, (err, content) => {
    if (err) return send(res, 404, { error: 'Not found' });
    send(res, 200, content, MIME[path.extname(filePath)]);
  });
}

let initPromise = null;
function init() {
  if (!initPromise) {
    initPromise = initDb().catch(e => console.error('DB init failed:', e.message))
      .then(() => {
        log('info', `deals-scanner up: ${Object.keys(db.products).length} products, ` +
          `last scan ${db.lastScanAt || 'never'} (${db.lastScanSource || 'none'})`);
        const stale = () => !db.lastScanAt ||
          Date.now() - new Date(db.lastScanAt).getTime() > SCAN_STALE_MS;
        if (stale()) scan().catch(() => {});
        setInterval(() => { if (stale()) scan().catch(() => {}); }, SCAN_INTERVAL_MS);
        save();
      });
  }
  return initPromise;
}

if (require.main === module) {
  const server = http.createServer((req, res) => handle(req, res, ''));
  init().finally(() => {
    server.listen(PORT, () => console.log(`Deals Scanner on http://localhost:${PORT}`));
  });
}

module.exports = { handle, init, analyse, ingestRows, scan };

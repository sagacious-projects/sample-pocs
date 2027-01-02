// Trading Analyst — zero-dependency Node server.
// Login-gated watchlist groups for Indian (NSE) stocks. Prices refresh
// every 10 minutes, only for stocks in some user's groups.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const obs = require('../../shared/observability').createObservability('trading-analyst', { version: 'v0.5' });

const PORT = process.env.PORT || 3000;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const DATABASE_URL = process.env.DATABASE_URL || '';
// Distinct state table so this app can share a Neon database with other
// POCs (e.g. collecting-polls uses app_state) without clobbering them.
const STATE_TABLE = /^[a-z_][a-z0-9_]*$/.test(process.env.STATE_TABLE || '')
  ? process.env.STATE_TABLE : 'app_state_trading';
const DATA_FILE = path.join(__dirname, 'data', 'trading.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const PRICE_INTERVAL_MS = 10 * 60 * 1000;
const MASTER_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const HISTORY_TTL_MS = 24 * 60 * 60 * 1000;
const HISTORY_RANGES = ['1mo','3mo','6mo','1y','5y','max'];
const HISTORY_CACHE_MAX = 200;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// Seed master (~100 major NSE symbols) so search works before/without the
// daily NSE CSV refresh.
const SEED_STOCKS = [
  ['RELIANCE','Reliance Industries'],['TCS','Tata Consultancy Services'],
  ['HDFCBANK','HDFC Bank'],['INFY','Infosys'],['ICICIBANK','ICICI Bank'],
  ['SBIN','State Bank of India'],['BHARTIARTL','Bharti Airtel'],
  ['ITC','ITC'],['LT','Larsen & Toubro'],['HINDUNILVR','Hindustan Unilever'],
  ['KOTAKBANK','Kotak Mahindra Bank'],['AXISBANK','Axis Bank'],
  ['BAJFINANCE','Bajaj Finance'],['MARUTI','Maruti Suzuki India'],
  ['SUNPHARMA','Sun Pharmaceutical Industries'],['TITAN','Titan Company'],
  ['ULTRACEMCO','UltraTech Cement'],['WIPRO','Wipro'],['ONGC','Oil & Natural Gas Corporation'],
  ['NTPC','NTPC'],['POWERGRID','Power Grid Corporation of India'],
  ['M&M','Mahindra & Mahindra'],['TATAMOTORS','Tata Motors'],
  ['TATASTEEL','Tata Steel'],['ADANIENT','Adani Enterprises'],
  ['ADANIPORTS','Adani Ports and SEZ'],['COALINDIA','Coal India'],
  ['ASIANPAINT','Asian Paints'],['HCLTECH','HCL Technologies'],
  ['NESTLEIND','Nestle India'],['JSWSTEEL','JSW Steel'],
  ['BAJAJFINSV','Bajaj Finserv'],['TECHM','Tech Mahindra'],
  ['INDUSINDBK','IndusInd Bank'],['GRASIM','Grasim Industries'],
  ['CIPLA','Cipla'],['DRREDDY','Dr Reddy\'s Laboratories'],
  ['EICHERMOT','Eicher Motors'],['BRITANNIA','Britannia Industries'],
  ['APOLLOHOSP','Apollo Hospitals Enterprise'],['DIVISLAB','Divi\'s Laboratories'],
  ['HEROMOTOCO','Hero MotoCorp'],['TATACONSUM','Tata Consumer Products'],
  ['BPCL','Bharat Petroleum Corporation'],['HINDALCO','Hindalco Industries'],
  ['SBILIFE','SBI Life Insurance'],['HDFCLIFE','HDFC Life Insurance'],
  ['BAJAJ-AUTO','Bajaj Auto'],['LTIM','LTIMindtree'],['SHRIRAMFIN','Shriram Finance'],
  ['BEL','Bharat Electronics'],['HAL','Hindustan Aeronautics'],
  ['IOC','Indian Oil Corporation'],['VEDL','Vedanta'],['DLF','DLF'],
  ['ZOMATO','Zomato (Eternal)'],['TRENT','Trent'],['JIOFIN','Jio Financial Services'],
  ['IRCTC','Indian Railway Catering and Tourism Corporation'],
  ['PNB','Punjab National Bank'],['BANKBARODA','Bank of Baroda'],
  ['CANBK','Canara Bank'],['IDFCFIRSTB','IDFC First Bank'],
  ['FEDERALBNK','Federal Bank'],['YESBANK','Yes Bank'],
  ['TATAPOWER','Tata Power'],['ADANIGREEN','Adani Green Energy'],
  ['ADANIPOWER','Adani Power'],['GAIL','GAIL (India)'],
  ['AMBUJACEM','Ambuja Cements'],['ACC','ACC'],['SHREECEM','Shree Cement'],
  ['DABUR','Dabur India'],['MARICO','Marico'],['GODREJCP','Godrej Consumer Products'],
  ['COLPAL','Colgate-Palmolive (India)'],['PIDILITIND','Pidilite Industries'],
  ['BERGEPAINT','Berger Paints India'],['HAVELLS','Havells India'],
  ['VOLTAS','Voltas'],['SIEMENS','Siemens'],['ABB','ABB India'],
  ['DMART','Avenue Supermarts'],['NAUKRI','Info Edge (India)'],
  ['PAYTM','One 97 Communications'],['POLICYBZR','PB Fintech'],
  ['NYKAA','FSN E-Commerce Ventures'],['IRFC','Indian Railway Finance Corporation'],
  ['RECLTD','REC'],['PFC','Power Finance Corporation'],
  ['MUTHOOTFIN','Muthoot Finance'],['CHOLAFIN','Cholamandalam Investment and Finance'],
  ['BAJAJHFL','Bajaj Housing Finance'],['LICI','Life Insurance Corporation of India'],
  ['GICRE','General Insurance Corporation of India'],['ICICIPRULI','ICICI Prudential Life Insurance'],
  ['ICICIGI','ICICI Lombard General Insurance'],['MCDOWELL-N','United Spirits'],
  ['UBL','United Breweries'],['INDIGO','InterGlobe Aviation'],
  ['SPICEJET','SpiceJet'],['CONCOR','Container Corporation of India'],
  ['MOTHERSON','Samvardhana Motherson International'],['BOSCHLTD','Bosch'],
  ['MRF','MRF'],['APOLLOTYRE','Apollo Tyres'],['TVSMOTOR','TVS Motor Company'],
  ['ASHOKLEY','Ashok Leyland'],['BHARATFORG','Bharat Forge'],
  ['LUPIN','Lupin'],['TORNTPHARM','Torrent Pharmaceuticals'],
  ['ALKEM','Alkem Laboratories'],['BIOCON','Biocon'],['AUROPHARMA','Aurobindo Pharma'],
].map(([symbol, name]) => ({ symbol, name }));

function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return {}; }
}
let db = load();
function ensureShape() {
  db.users ||= []; db.sessions ||= {}; db.groups ||= []; // watchlist groups
  db.prices ||= {}; // symbol -> {price, prevClose, changePct, currency, at, stale}
  db.historyCache ||= {}; // 'SYM|range' -> {fetchedAt, points:[{t,o,h,l,c,v}]}
  if (!Array.isArray(db.stockMaster) || !db.stockMaster.length) {
    db.stockMaster = SEED_STOCKS; db.masterUpdatedAt = null; // seed = stale, refresh soon
  }
}
ensureShape();

// Persistent storage: Neon Postgres (free tier) via HTTP SQL API when
// DATABASE_URL is set; JSON file locally otherwise. Whole state = one JSONB row.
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
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}
async function initDb() {
  if (!DATABASE_URL) { console.log('Storage: local JSON file'); return; }
  await neonQuery(`CREATE TABLE IF NOT EXISTS ${STATE_TABLE} (id int PRIMARY KEY, data jsonb NOT NULL)`);
  const res = await neonQuery(`SELECT data FROM ${STATE_TABLE} WHERE id = 1`);
  const row = res.rows?.[0];
  if (row?.data) { db = row.data; ensureShape(); }
  console.log('Storage: Neon Postgres,', db.stockMaster.length, 'stocks in master,',
    db.groups.length, 'groups loaded');
}

// ---- Stock master (NSE equity list) ----
function parseEquityCsv(csv) {
  const lines = csv.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const header = lines[0].split(',').map(h => h.trim().toUpperCase());
  const si = header.indexOf('SYMBOL'), ni = header.indexOf('NAME OF COMPANY');
  if (si < 0) return [];
  const out = [];
  for (const line of lines.slice(1)) {
    // Names may contain commas inside quotes; simple quoted-CSV split.
    const cols = line.match(/("([^"]*)"|[^,]*)(,|$)/g)?.map(c =>
      c.replace(/,$/, '').replace(/^"|"$/g, '').trim()) || [];
    const symbol = (cols[si] || '').toUpperCase();
    if (!symbol) continue;
    out.push({ symbol, name: (ni >= 0 && cols[ni]) || symbol });
  }
  return out;
}
async function refreshMaster() {
  try {
    const r = await fetch('https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv', {
      headers: { 'User-Agent': UA, 'Accept': 'text/csv,*/*',
        'Referer': 'https://www.nseindia.com/' },
    });
    if (!r.ok) throw new Error('NSE CSV HTTP ' + r.status);
    const stocks = parseEquityCsv(await r.text());
    if (stocks.length < 100) throw new Error('NSE CSV parsed only ' + stocks.length);
    db.stockMaster = stocks;
    db.masterUpdatedAt = new Date().toISOString();
    save();
    console.log('Stock master refreshed:', stocks.length, 'symbols');
    return { ok: true, count: stocks.length, updatedAt: db.masterUpdatedAt };
  } catch (e) {
    console.error('Stock master refresh failed (keeping existing):', e.message);
    return { ok: false, error: e.message, count: db.stockMaster.length,
      updatedAt: db.masterUpdatedAt };
  }
}
function searchStocks(q) {
  q = String(q || '').trim().toUpperCase();
  if (!q) return db.stockMaster.slice(0, 20);
  const starts = [], contains = [];
  for (const s of db.stockMaster) {
    if (s.symbol.startsWith(q)) starts.push(s);
    else if (s.symbol.includes(q) || s.name.toUpperCase().includes(q)) contains.push(s);
    if (starts.length >= 20) break;
  }
  return [...starts, ...contains].slice(0, 20);
}

// ---- Prices (Yahoo Finance chart API, watched symbols only) ----
function watchedSymbols() {
  return [...new Set(db.groups.flatMap(g => g.symbols || []))];
}
async function fetchPrice(symbol) {
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' +
    encodeURIComponent(symbol) + '.NS?interval=1d&range=5d';
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
  if (!r.ok) throw new Error('Yahoo HTTP ' + r.status);
  const data = await r.json();
  const meta = data?.chart?.result?.[0]?.meta;
  if (!meta || typeof meta.regularMarketPrice !== 'number')
    throw new Error('No price in Yahoo response');
  const price = meta.regularMarketPrice;
  const prevClose = meta.chartPreviousClose ?? meta.previousClose ?? null;
  return {
    price, prevClose,
    changePct: prevClose ? ((price - prevClose) / prevClose) * 100 : null,
    currency: meta.currency || 'INR', exchange: meta.exchangeName || 'NSE',
    at: new Date().toISOString(), stale: false,
  };
}
let priceRefreshRunning = false;
async function refreshPrices() {
  if (priceRefreshRunning) return { ok: true, skipped: true };
  const symbols = watchedSymbols();
  if (!symbols.length) return { ok: true, count: 0 };
  priceRefreshRunning = true;
  let ok = 0, failed = 0;
  try {
    for (const symbol of symbols) {
      try { db.prices[symbol] = await fetchPrice(symbol); ok++; }
      catch (e) {
        failed++;
        if (db.prices[symbol]) db.prices[symbol].stale = true; // keep old price
        console.error('Price fetch failed', symbol, e.message);
      }
    }
    save();
  } finally { priceRefreshRunning = false; }
  console.log('Prices refreshed:', ok, 'ok,', failed, 'failed, of', symbols.length, 'watched');
  return { ok: true, count: symbols.length, updated: ok, failed };
}

// ---- Historical data (Yahoo chart API, on demand + 24h cache) ----
// Fetched only when a user opens a stock in their groups; never bulk-stored.
async function fetchHistory(symbol, range) {
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' +
    encodeURIComponent(symbol) + '.NS?interval=1d&range=' + range;
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
  if (!r.ok) throw new Error('Yahoo HTTP ' + r.status);
  const data = await r.json();
  const result = data?.chart?.result?.[0];
  const ts = result?.timestamp || [];
  const q = result?.indicators?.quote?.[0] || {};
  const adj = result?.indicators?.adjclose?.[0]?.adjclose || [];
  const round = v => v == null ? null : Math.round(v * 100) / 100;
  const points = [];
  for (let i = 0; i < ts.length; i++) {
    if (q.close?.[i] == null) continue; // filter nulls (non-trading days)
    const pt = { t: ts[i], o: round(q.open?.[i]), h: round(q.high?.[i]),
      l: round(q.low?.[i]), c: round(q.close[i]), v: q.volume?.[i] ?? null };
    if (adj[i] != null) pt.a = round(adj[i]);
    points.push(pt);
  }
  if (!points.length) throw new Error('No history in Yahoo response');
  return points;
}
function pruneHistoryCache() {
  const keys = Object.keys(db.historyCache);
  if (keys.length <= HISTORY_CACHE_MAX) return;
  keys.sort((a, b) => new Date(db.historyCache[a].fetchedAt) - new Date(db.historyCache[b].fetchedAt));
  for (const k of keys.slice(0, keys.length - HISTORY_CACHE_MAX)) delete db.historyCache[k];
}
async function getHistory(symbol, range) {
  const key = symbol + '|' + range;
  const hit = db.historyCache[key];
  if (hit && Date.now() - new Date(hit.fetchedAt).getTime() < HISTORY_TTL_MS)
    return { symbol, range, points: hit.points, cached: true, fetchedAt: hit.fetchedAt };
  try {
    const points = await fetchHistory(symbol, range);
    db.historyCache[key] = { fetchedAt: new Date().toISOString(), points };
    pruneHistoryCache(); save();
    return { symbol, range, points, cached: false, fetchedAt: db.historyCache[key].fetchedAt };
  } catch (e) {
    if (hit) return { symbol, range, points: hit.points, cached: true, stale: true,
      fetchedAt: hit.fetchedAt }; // serve stale cache rather than fail
    throw e;
  }
}

// ---- Auth (Google Sign-In, tokeninfo verification) ----
function sessionUser(req) {
  const m = (req.headers.cookie || '').match(/session=([a-f0-9]+)/);
  if (!m) return null;
  const userId = db.sessions[m[1]];
  return db.users.find(u => u.id === userId) || null;
}
async function verifyGoogleToken(credential) {
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' +
    encodeURIComponent(credential));
  if (!r.ok) return null;
  const info = await r.json();
  if (GOOGLE_CLIENT_ID && info.aud !== GOOGLE_CLIENT_ID) return null;
  if (!info.sub || !info.name) return null;
  return { sub: info.sub, name: info.name, email: info.email || null };
}

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' https://accounts.google.com; " +
    "style-src 'self' 'unsafe-inline' https://accounts.google.com; img-src 'self' https: data:; " +
    "connect-src 'self' https://accounts.google.com; frame-src https://accounts.google.com",
};
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, ...SEC_HEADERS });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });
}
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
const hits = new Map();
function rateLimited(req, limit, windowMs) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now();
  const key = ip + '|' + req.url.split('?')[0];
  const arr = (hits.get(key) || []).filter(ts => now - ts < windowMs);
  arr.push(now); hits.set(key, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > limit;
}
const masterName = (symbol) =>
  db.stockMaster.find(s => s.symbol === symbol)?.name || symbol;
function publicGroup(g) {
  return {
    id: g.id, name: g.name, createdAt: g.createdAt,
    stocks: (g.symbols || []).map(symbol => ({
      symbol, name: masterName(symbol), price: db.prices[symbol] || null,
    })),
  };
}

// Request handler. Standalone: basePath ''. Mounted by the
// sagacious-projects gateway: basePath '/trading-analyst' (prefix stripped
// here; cookie Path scoped to the prefix).
async function handle(req, res, basePath = '') {
  obs.track(req, res);
  if (req.method === 'POST' && rateLimited(req, 30, 60_000))
    return send(res, 429, { error: 'Too many requests — please wait a minute' });
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (basePath && (url.pathname === basePath || url.pathname.startsWith(basePath + '/')))
    url.pathname = url.pathname.slice(basePath.length) || '/';
  const cookiePath = basePath || '/';
  const parts = url.pathname.split('/').filter(Boolean);
  if (obs.handleApi(req, res, url.pathname, send)) return;

  if (url.pathname === '/api/config')
    return send(res, 200, { googleClientId: GOOGLE_CLIENT_ID || null });
  if (url.pathname === '/api/me') {
    const u = sessionUser(req);
    return send(res, 200, u ? { name: u.name, email: u.email } : null);
  }
  if (url.pathname === '/api/auth/google' && req.method === 'POST') {
    const b = await readBody(req);
    const profile = b.credential ? await verifyGoogleToken(b.credential) : null;
    if (!profile) return send(res, 401, { error: 'Google sign-in could not be verified' });
    let user = db.users.find(u => u.sub === profile.sub);
    if (!user) {
      user = { id: crypto.randomUUID(), sub: profile.sub, name: profile.name,
        email: profile.email, createdAt: new Date().toISOString() };
      db.users.push(user);
    } else { user.name = profile.name; user.email = profile.email; }
    const token = crypto.randomBytes(24).toString('hex');
    db.sessions[token] = user.id; save();
    obs.event('sign_in', `sign-in: ${user.email}`);
    res.writeHead(200, { 'Content-Type': 'application/json',
      'Set-Cookie': `session=${token}; HttpOnly; Secure; Path=${cookiePath}; SameSite=Lax; Max-Age=${30 * 86400}` });
    return res.end(JSON.stringify({ name: user.name, email: user.email }));
  }
  if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
    const m = (req.headers.cookie || '').match(/session=([a-f0-9]+)/);
    if (m) delete db.sessions[m[1]];
    save();
    res.writeHead(200, { 'Content-Type': 'application/json',
      'Set-Cookie': `session=; HttpOnly; Secure; Path=${cookiePath}; Max-Age=0` });
    return res.end(JSON.stringify({ ok: true }));
  }

  // Everything below requires login — no data before login.
  if (parts[0] === 'api') {
    const user = sessionUser(req);
    if (!user) return send(res, 401, { error: 'Sign in first' });

    if (url.pathname === '/api/stocks' && req.method === 'GET') {
      return send(res, 200, {
        stocks: searchStocks(url.searchParams.get('q')),
        masterCount: db.stockMaster.length, masterUpdatedAt: db.masterUpdatedAt,
      });
    }
    if (url.pathname === '/api/stocks/refresh-master' && req.method === 'POST') {
      const result = await refreshMaster();
      return send(res, result.ok ? 200 : 502, result);
    }
    if (url.pathname === '/api/prices/refresh' && req.method === 'POST') {
      return send(res, 200, await refreshPrices());
    }
    if (parts[1] === 'history' && parts.length === 3 && req.method === 'GET') {
      const symbol = decodeURIComponent(parts[2]).toUpperCase();
      const range = url.searchParams.get('range') || '1y';
      if (!HISTORY_RANGES.includes(range))
        return send(res, 400, { error: 'Range must be one of ' + HISTORY_RANGES.join(', ') });
      const inMine = db.groups.some(g => g.ownerId === user.id && (g.symbols || []).includes(symbol));
      if (!inMine) return send(res, 403, { error: 'Add ' + symbol + ' to one of your groups first' });
      try { return send(res, 200, await getHistory(symbol, range)); }
      catch (e) {
        console.error('History fetch failed', symbol, range, e.message);
        return send(res, 502, { error: 'Could not fetch history for ' + symbol });
      }
    }
    if (parts[1] === 'groups') {
      const mine = () => db.groups.filter(g => g.ownerId === user.id);
      if (parts.length === 2 && req.method === 'GET') {
        if (!user.seededGroups) {
          user.seededGroups = true;
          for (const name of ['Group 1', 'Group 2', 'Group 3'])
            if (!mine().some(g => g.name === name))
              db.groups.push({ id: crypto.randomUUID(), ownerId: user.id, name,
                symbols: [], createdAt: new Date().toISOString() });
          save();
        }
        return send(res, 200, { groups: mine().map(publicGroup) });
      }
      if (parts.length === 2 && req.method === 'POST') {
        const b = await readBody(req);
        const name = String(b.name || '').trim().slice(0, 80);
        if (!name) return send(res, 400, { error: 'Group name required' });
        const g = { id: crypto.randomUUID(), ownerId: user.id, name,
          symbols: [], createdAt: new Date().toISOString() };
        db.groups.push(g); save();
        return send(res, 200, { group: publicGroup(g) });
      }
      const g = db.groups.find(x => x.id === parts[2] && x.ownerId === user.id);
      if (!g) return send(res, 404, { error: 'Group not found' });
      if (parts.length === 3 && req.method === 'PUT') {
        const b = await readBody(req);
        const name = String(b.name || '').trim().slice(0, 80);
        if (!name) return send(res, 400, { error: 'Group name required' });
        g.name = name; save();
        return send(res, 200, { group: publicGroup(g) });
      }
      if (parts.length === 3 && req.method === 'DELETE') {
        db.groups = db.groups.filter(x => x.id !== g.id); save();
        return send(res, 200, { ok: true });
      }
      if (parts.length === 4 && parts[3] === 'stocks' && req.method === 'POST') {
        const b = await readBody(req);
        const symbol = String(b.symbol || '').trim().toUpperCase();
        if (!db.stockMaster.some(s => s.symbol === symbol))
          return send(res, 400, { error: 'Unknown NSE symbol: ' + symbol });
        if (!g.symbols.includes(symbol)) g.symbols.push(symbol);
        save();
        refreshPrices().catch(() => {}); // fetch its price promptly, don't block
        return send(res, 200, { group: publicGroup(g) });
      }
      if (parts.length === 5 && parts[3] === 'stocks' && req.method === 'DELETE') {
        const symbol = decodeURIComponent(parts[4]).toUpperCase();
        g.symbols = g.symbols.filter(s => s !== symbol); save();
        return send(res, 200, { group: publicGroup(g) });
      }
    }
    return send(res, 404, { error: 'Not found' });
  }

  // Static files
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
        // Daily master refresh: attempt on startup if older than 24h (or seed
        // only), then check hourly. Prices: every 10 minutes, watched only.
        const masterStale = () => !db.masterUpdatedAt ||
          Date.now() - new Date(db.masterUpdatedAt).getTime() > MASTER_MAX_AGE_MS;
        if (masterStale()) refreshMaster().catch(() => {});
        setInterval(() => { if (masterStale()) refreshMaster().catch(() => {}); }, 60 * 60 * 1000);
        refreshPrices().catch(() => {});
        setInterval(() => refreshPrices().catch(() => {}), PRICE_INTERVAL_MS);
      });
  }
  return initPromise;
}

if (require.main === module) {
  const server = http.createServer((req, res) => handle(req, res, ''));
  init().finally(() => {
    server.listen(PORT, () => console.log(`Trading Analyst running on http://localhost:${PORT}`));
  });
}

module.exports = { handle, init, fetchHistory, getHistory, obs };

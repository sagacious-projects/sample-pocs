// Deals Scanner — zero-dependency Node server.
// Scans grocery portals (FirstClub first) for genuine deals: price history
// is stored so a "discount" can be judged against what the item usually
// costs, not just its (often inflated) MRP. Browsing is public; Google
// sign-in unlocks per-user expected prices, tracked items and
// uninterested items (admin's expected prices are shown to everyone
// else only as a separate "Admin suggested" label — they never move an
// item into another user's Waiting section). JSON API is
// designed for an AI assistant to filter per-user; logs are admin-only
// (Logs tab in the UI + GET /api/logs, 401 signed out / 403 non-admin).
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const obs = require('../../shared/observability').createObservability('deals-scanner', { version: 'v2.4' });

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
const INGEST_TOKEN = process.env.INGEST_TOKEN || ''; // if set, ingest requires x-ingest-token
// Same Google OAuth client/origin as the gateway (env is shared by mounts).
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const ADMIN_EMAIL = 'nithin.krishna.t@gmail.com';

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
  db.users ||= [];     // [{id,sub,name,email,role,createdAt}]
  db.sessions ||= {};  // token -> userId
  db.prefs ||= {};     // userId -> fsn -> {expectedPrice,notWorth,tracked,uninterested,updatedAt}
  db.adminDefaults ||= {}; // fsn -> {expectedPrice,notWorth,updatedAt} (admin-set)
  db.alerts ||= [];    // [{id,userId,fsn,type,price,prevPrice,expected,at,seen,emailedAt}]
  db.lastDigestDateIST ||= null; // YYYY-MM-DD (IST) of last completed daily email digest
  db.lastScanAt ||= null;
  db.lastScanSource ||= null;
}
ensureShape();

function log(level, msg, event) {
  const o = obs.log(level, msg, event); // standard logs/metrics (masked)
  const entry = { t: o.t, level, msg: o.msg };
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
      historyMin: null, historyMedian: null, spark: [] };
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
    historyPoints: prices.length, historyMin: r2(min), historyMedian: r2(med),
    spark: prices.slice(-20) }; // last <=20 prices for UI sparkline
}

// ---- Ingest / scan ----
function detectAlerts(changed, t) {
  // Per-user alerts on price transitions: at_price (crossed to <= own
  // expected) takes precedence; otherwise tracked price_drop. Shown
  // in-app (bell) and emailed in the daily 17:30 IST digest below.
  let created = 0;
  for (const [fsn, prevPrice] of changed) {
    const prod = db.products[fsn];
    if (!prod || prevPrice == null || prod.price >= prevPrice) continue;
    for (const [userId, prefs] of Object.entries(db.prefs)) {
      const pref = prefs?.[fsn];
      if (!pref || pref.uninterested) continue;
      const exp = pref.expectedPrice ?? null;
      const atPrice = exp != null && !pref.notWorth &&
        prevPrice > exp && prod.price <= exp;
      if (!atPrice && !pref.tracked) continue;
      db.alerts.push({ id: crypto.randomUUID(), userId, fsn,
        type: atPrice ? 'at_price' : 'price_drop',
        price: prod.price, prevPrice, expected: exp,
        name: prod.name, brand: prod.brand, qty: prod.qty,
        at: t, seen: false, emailedAt: null });
      created++;
    }
  }
  if (db.alerts.length > 1000) db.alerts = db.alerts.slice(-1000);
  if (created) log('info', `alerts: ${created} created`, 'alert');
  return created;
}
function ingestRows(rows, portal = 'firstclub', source = 'ingest', at = null) {
  const t = at || new Date().toISOString();
  const day = t.slice(0, 10);
  let added = 0, updated = 0, points = 0;
  const changed = new Map(); // fsn -> price before this ingest
  for (const r of rows || []) {
    const fsn = String(r.fsn || '').trim();
    const price = Number(r.price), mrp = Number(r.mrp);
    if (!fsn || !(price > 0) || !(mrp > 0)) continue;
    const off = r.off != null ? Number(r.off) : Math.round((1 - price / mrp) * 100);
    const existing = db.products[fsn];
    if (existing && !changed.has(fsn)) changed.set(fsn, existing.price);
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
  const alertsCreated = detectAlerts(changed, t);
  db.lastScanAt = t; db.lastScanSource = source;
  log('info', `ingest (${source}): ${added} new, ${updated} updated, ` +
    `${points} history points, ${Object.keys(db.products).length} products total`);
  save();
  return { added, updated, points, alertsCreated, total: Object.keys(db.products).length, at: t };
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
    'Source': 'demand_app', 'App-Version': '264457', 'User-Agent': 'deals-scanner/0.2' };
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


// ---- Mailer + daily alert digest (Gmail API, same as Collecting Forms) ----
// Env: GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN
// (OAuth for sagacious.projects@gmail.com with gmail.send scope; secret,
// Render env only). Without all three, no email is sent and alerts stay
// un-emailed so they go out once the env is set.
const MAIL_FROM = 'Sagacious Projects <sagacious.projects@gmail.com>';
const DIGEST_HOUR_IST = 17, DIGEST_MIN_IST = 30; // daily 17:30 IST
const gmailConfigured = () => !!(process.env.GMAIL_CLIENT_ID &&
  process.env.GMAIL_CLIENT_SECRET && process.env.GMAIL_REFRESH_TOKEN);
const cleanHeader = v => String(v || '').replace(/[\r\n]+/g, ' ').trim();
async function sendMail(to, subject, text) {
  const { GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN } = process.env;
  to = cleanHeader(to);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to))
    return { sent: false, error: 'invalid recipient' };
  if (!gmailConfigured())
    return { sent: false, skipped: true, reason: 'Gmail env not set' };
  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: GMAIL_CLIENT_ID,
        client_secret: GMAIL_CLIENT_SECRET, refresh_token: GMAIL_REFRESH_TOKEN,
        grant_type: 'refresh_token' }),
    });
    const tokenData = await tokenRes.json().catch(() => ({}));
    if (!tokenData.access_token) {
      log('error', `gmail token refresh failed (${tokenRes.status}): ` +
        (tokenData.error || 'no access_token'), 'email');
      return { sent: false, error: tokenData.error || 'token refresh failed' };
    }
    const mime = `From: ${MAIL_FROM}\r\nTo: ${to}\r\n` +
      `Subject: ${cleanHeader(subject)}\r\nMIME-Version: 1.0\r\n` +
      `Content-Type: text/plain; charset=utf-8\r\n\r\n${text}`;
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenData.access_token}`,
        'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: Buffer.from(mime).toString('base64url') }),
    });
    if (!r.ok) {
      const txt = await r.text().catch(() => '');
      log('error', `gmail send failed (${r.status}) to ${to}: ${txt.slice(0, 200)}`, 'email');
      return { sent: false, error: 'gmail send failed ' + r.status };
    }
    log('info', `gmail sent: ${cleanHeader(subject)} -> ${to}`, 'email');
    return { sent: true };
  } catch (e) {
    log('error', 'gmail send error: ' + e.message, 'email');
    return { sent: false, error: e.message };
  }
}

// IST wall-clock parts for a Date (Render runs UTC; digest is IST-timed).
function istParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = t => parts.find(x => x.type === t)?.value;
  return { date: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour')), minute: Number(get('minute')) };
}
const inr = n => '₹' + Number(n).toLocaleString('en-IN');
function alertLine(a) {
  const name = [a.brand, a.name].filter(Boolean).join(' ').trim() || a.fsn;
  const qty = a.qty ? ` (${a.qty})` : '';
  return a.type === 'at_price'
    ? `- ✅ ${name}${qty}: now ${inr(a.price)} (was ${inr(a.prevPrice)}), ` +
      `at/below your expected ${inr(a.expected)}`
    : `- 📉 ${name}${qty}: now ${inr(a.price)} (was ${inr(a.prevPrice)})`;
}
function buildDigest(user, alerts) {
  const atPrice = alerts.filter(a => a.type === 'at_price');
  const drops = alerts.filter(a => a.type !== 'at_price');
  const lines = [`Hi ${user.name || 'there'},`, '',
    'Your Deals Scanner price alerts:', ''];
  if (atPrice.length) lines.push('✅ At your price:', ...atPrice.map(alertLine), '');
  if (drops.length) lines.push('📉 Tracked price drops:', ...drops.map(alertLine), '');
  lines.push('Open Deals Scanner: https://sagacious-projects.onrender.com/deals-scanner/',
    'Prices change; verify in the app before buying.', '',
    '— Sagacious Projects (testing/draft POC)');
  return { subject: `Deals Scanner: ${alerts.length} price alert${alerts.length === 1 ? '' : 's'}` +
      (atPrice.length ? ` (${atPrice.length} at your price)` : ''),
    text: lines.join('\n') };
}
// One digest per user per day: unseen, not-yet-emailed alerts (at_price +
// tracked price_drop). emailedAt is stamped only after a successful
// send, so failures retry and successes never duplicate.
let digestRunning = false;
async function runDailyDigest(now = new Date()) {
  if (digestRunning) return { ok: false, reason: 'already running' };
  if (!gmailConfigured()) {
    log('warn', 'daily digest skipped: Gmail env not set', 'email');
    return { ok: false, skipped: true, reason: 'Gmail env not set' };
  }
  digestRunning = true;
  try {
    const byUser = new Map();
    for (const a of db.alerts)
      if (!a.seen && !a.emailedAt) {
        if (!byUser.has(a.userId)) byUser.set(a.userId, []);
        byUser.get(a.userId).push(a);
      }
    let emailedUsers = 0, emailedAlerts = 0, failures = 0;
    for (const [userId, alerts] of byUser) {
      const user = db.users.find(u => u.id === userId);
      if (!user?.email) { failures++; continue; }
      const { subject, text } = buildDigest(user, alerts);
      const res = await sendMail(user.email, subject, text);
      if (res.sent) {
        const at = new Date().toISOString();
        alerts.forEach(a => { a.emailedAt = at; });
        emailedUsers++; emailedAlerts += alerts.length;
      } else failures++;
    }
    // Mark the day done only when nothing failed; otherwise the
    // scheduler retries (throttled) and un-emailed alerts carry over.
    if (!failures) db.lastDigestDateIST = istParts(now).date;
    if (emailedUsers || failures)
      log(failures ? 'warn' : 'info',
        `daily digest: ${emailedAlerts} alerts to ${emailedUsers} users, ${failures} failures`, 'email');
    save();
    return { ok: !failures, emailedUsers, emailedAlerts, failures };
  } finally { digestRunning = false; }
}
let lastDigestAttempt = 0;
function digestDue(now = new Date()) {
  const ist = istParts(now);
  return (ist.hour > DIGEST_HOUR_IST ||
    (ist.hour === DIGEST_HOUR_IST && ist.minute >= DIGEST_MIN_IST)) &&
    db.lastDigestDateIST !== ist.date;
}
function checkDigest() {
  // Catch-up friendly: Render free sleeps when idle, so this runs on
  // wake too — a digest missed at 17:30 goes out later the same IST
  // day; alerts from a fully-missed day ride the next day's digest.
  if (!digestDue() || Date.now() - lastDigestAttempt < 15 * 60 * 1000) return;
  lastDigestAttempt = Date.now();
  runDailyDigest().catch(e => log('error', 'daily digest failed: ' + e.message, 'email'));
}

// ---- Auth (Google Sign-In, tokeninfo verification; same as trading-analyst) ----
const roleFor = email =>
  String(email || '').toLowerCase() === ADMIN_EMAIL ? 'admin' : 'user';
const publicUser = u => u && ({ id: u.id, name: u.name, email: u.email, role: u.role });
function sessionUser(req) {
  const m = (req.headers.cookie || '').match(/deals_session=([a-f0-9]+)/);
  if (!m) return null;
  const user = db.users.find(u => u.id === db.sessions[m[1]]) || null;
  if (user) user.role = roleFor(user.email); // role follows the email, always
  return user;
}
async function verifyGoogleToken(credential) {
  try {
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' +
      encodeURIComponent(credential));
    if (!r.ok) return null;
    const info = await r.json();
    if (GOOGLE_CLIENT_ID && info.aud !== GOOGLE_CLIENT_ID) return null;
    if (!info.sub || !info.email) return null;
    return { sub: info.sub, name: info.name || info.email, email: info.email };
  } catch { return null; }
}

// Per-user prefs. Expected price minimum is Rs 1: entering 0 means
// "not worth it" and is stored as expectedPrice 1 + notWorth flag.
function normaliseExpected(v) {
  if (v === null || v === '') return { expectedPrice: null, notWorth: false };
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1000000)
    throw new Error('Expected price must be between 0 and 1000000');
  if (n === 0) return { expectedPrice: 1, notWorth: true };
  return { expectedPrice: Math.max(1, r2(n)), notWorth: false };
}
function setPref(user, fsn, patch) {
  if (!db.products[fsn]) throw new Error('Product not found: ' + fsn);
  const mine = db.prefs[user.id] ||= {};
  const cur = mine[fsn] || { expectedPrice: null, notWorth: false, tracked: false, uninterested: false };
  if ('expectedPrice' in patch || 'notWorth' in patch) {
    const norm = normaliseExpected(
      patch.notWorth === true ? 0 : patch.expectedPrice);
    cur.expectedPrice = norm.expectedPrice;
    cur.notWorth = norm.notWorth;
    // Admin's expected prices are also shown to other users, but only
    // as a separate "Admin suggested" label (see withPrefs).
    if (user.role === 'admin') {
      if (norm.expectedPrice == null) delete db.adminDefaults[fsn];
      else db.adminDefaults[fsn] = { ...norm, updatedAt: new Date().toISOString() };
    }
  }
  if ('tracked' in patch) cur.tracked = !!patch.tracked;
  // Personal only: unlike expected prices, an admin's uninterested flag
  // is never copied to adminDefaults or shown to / hidden for others.
  if ('uninterested' in patch) cur.uninterested = !!patch.uninterested;
  cur.updatedAt = new Date().toISOString();
  mine[fsn] = cur;
  const p = db.products[fsn];
  log('info', `pref: ${user.email} (${user.role}) ${p.brand} ${p.name} [${fsn}] ` +
    `expected=${cur.expectedPrice ?? '-'}${cur.notWorth ? ' (not worth)' : ''} tracked=${cur.tracked} uninterested=${!!cur.uninterested}`);
  save();
  return cur;
}
// Attach the viewer's expected price / tracked / uninterested flags.
// The viewer's OWN expected price and the admin's suggested price are
// separate fields: userExpectedPrice/notWorth/diffFromExpected* are
// own-only (they drive the Waiting section), while adminSuggestedPrice/
// adminNotWorth are just a label shown to everyone. expectedSource says
// which one the row should headline ('own' wins over 'admin').
function withPrefs(deal, user) {
  const own = user ? db.prefs[user.id]?.[deal.fsn] : null;
  const def = db.adminDefaults[deal.fsn] || null;
  const ownPrice = own?.expectedPrice ?? null;
  const src = ownPrice != null ? 'own'
    : def?.expectedPrice != null ? 'admin' : null;
  const diff = ownPrice != null ? r2(deal.price - ownPrice) : null;
  return { ...deal,
    userExpectedPrice: ownPrice,
    adminSuggestedPrice: def?.expectedPrice ?? null,
    adminNotWorth: !!def?.notWorth,
    expectedSource: src,
    notWorth: !!own?.notWorth,
    tracked: !!own?.tracked,
    uninterested: !!own?.uninterested,
    diffFromExpected: diff,
    diffFromExpectedPct: ownPrice != null && !own.notWorth
      ? r2(diff / ownPrice * 100) : null,
    atOrBelowExpected: ownPrice != null ? deal.price <= ownPrice : null };
}

// ---- HTTP ----
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' https://accounts.google.com; " +
    "style-src 'self' 'unsafe-inline' https://accounts.google.com; img-src 'self' https: data:; " +
    "connect-src 'self' https://accounts.google.com; frame-src https://accounts.google.com",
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

function dealsQuery(url, user = null) {
  const portal = url.searchParams.get('portal') || 'firstclub';
  const category = (url.searchParams.get('category') || '').toLowerCase();
  const minOff = Number(url.searchParams.get('minOff') || 0);
  const verdict = url.searchParams.get('verdict') || '';
  const q = (url.searchParams.get('q') || '').toLowerCase();
  // Pagination: 100 items/page max (landing page was one huge scroll).
  const limit = Math.min(Math.max(Math.floor(Number(url.searchParams.get('limit') || 100)) || 100, 1), 100);
  const pageParam = Math.floor(Number(url.searchParams.get('page') || 1)) || 1;
  const sort = url.searchParams.get('sort') || 'relevance';
  const trackedOnly = ['1', 'true'].includes(url.searchParams.get('tracked') || '') ||
    ['1', 'true'].includes(url.searchParams.get('trackedOnly') || '');
  // Uninterested items are hidden from every list unless explicitly shown
  // (so the user can view and undo them); signed-out users have none.
  const showUninterested =
    ['1', 'true'].includes(url.searchParams.get('showUninterested') || '');
  // Waiting-for-price: signed-in user's OWN expected price (never the
  // admin suggestion, not notWorth) and current price still above it.
  // Such items are excluded from the main deals/steals lists and shown
  // in their own section (waiting=1); at/below expected they stay in
  // Deals. Admin-suggested-only items always stay in Deals. Signed-out
  // browsing is unchanged. includeWaiting=1 opts out (tracked section).
  const waitingOnly = ['1', 'true'].includes(url.searchParams.get('waiting') || '');
  const includeWaiting =
    ['1', 'true'].includes(url.searchParams.get('includeWaiting') || '');
  const isWaiting = p => !!user && p.expectedSource === 'own'
    && p.userExpectedPrice != null && !p.notWorth
    && p.price > p.userExpectedPrice;
  // At-your-price: signed-in user's OWN expected price met
  // (price <= expected, never the admin suggestion, not not-worth).
  // atPrice=1 returns only those, biggest saving % first. They stay in
  // the main Deals list, but excludeAtPrice=1 drops them from the
  // Steal-deals section so the top section isn't duplicated there.
  const atPriceOnly = ['1', 'true'].includes(url.searchParams.get('atPrice') || '');
  const excludeAtPrice =
    ['1', 'true'].includes(url.searchParams.get('excludeAtPrice') || '');
  const isAtPrice = p => !!user && p.expectedSource === 'own'
    && p.userExpectedPrice != null && !p.notWorth
    && p.price <= p.userExpectedPrice;
  let rows = Object.values(db.products)
    .filter(p => p.portal === portal && p.stock !== false)
    .map(p => withPrefs(analyse(p), user))
    .filter(p => (showUninterested || !p.uninterested)
      && (waitingOnly ? isWaiting(p) : (includeWaiting || !isWaiting(p)))
      && (atPriceOnly ? isAtPrice(p) : (!excludeAtPrice || !isAtPrice(p)))
      && (!trackedOnly || p.tracked) && p.off >= minOff
      && (!category || p.cat.toLowerCase() === category)
      && (!verdict || p.verdict === verdict)
      && (!q || `${p.brand} ${p.name} ${p.cat}`.toLowerCase().includes(q)));
  const rank = { steal: 0, good: 1, ok: 2, inflated: 3 };
  const nullLast = v => v == null ? Infinity : v;
  const sorts = {
    relevance: (a, b) => rank[a.verdict] - rank[b.verdict] || b.off - a.off,
    off: (a, b) => b.off - a.off, // legacy
    verdict: (a, b) => rank[a.verdict] - rank[b.verdict] || b.off - a.off,
    discount: (a, b) => b.off - a.off,
    saving: (a, b) => nullLast(a.diffFromExpectedPct) - nullLast(b.diffFromExpectedPct),
    closest: (a, b) => nullLast(a.diffFromExpectedPct == null ? null : Math.abs(a.diffFromExpectedPct))
      - nullLast(b.diffFromExpectedPct == null ? null : Math.abs(b.diffFromExpectedPct)),
    price_asc: (a, b) => a.price - b.price,
    price_desc: (a, b) => b.price - a.price,
  };
  rows.sort(atPriceOnly || waitingOnly
    ? (a, b) => a.diffFromExpectedPct - b.diffFromExpectedPct
    : sorts[sort] || sorts.relevance);
  const categories = [...new Set(Object.values(db.products)
    .filter(p => p.portal === portal).map(p => p.cat))].sort();
  const count = rows.length;
  const pages = Math.max(1, Math.ceil(count / limit));
  // Clamp out-of-range pages (e.g. last item on a page was just hidden).
  const page = Math.min(Math.max(pageParam, 1), pages);
  const deals = rows.slice((page - 1) * limit, page * limit);
  return { portal, user: publicUser(user), trackedOnly, showUninterested,
    waitingOnly, atPriceOnly,
    count, total: count, page, pages, limit, returned: deals.length,
    lastScanAt: db.lastScanAt, lastScanSource: db.lastScanSource,
    categories, deals };
}

async function handle(req, res, basePath = '') {
  obs.track(req, res);
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (basePath && url.pathname.startsWith(basePath))
    url.pathname = url.pathname.slice(basePath.length) || '/';
  const parts = url.pathname.split('/').filter(Boolean);
  const cookiePath = basePath || '/';
  const user = sessionUser(req);
  // Logs are admin-only (UI tab + API). Gate before obs.handleApi, which
  // serves /api/logs itself; health/metrics stay public per the standard.
  if (url.pathname === '/api/logs' && req.method === 'GET') {
    if (!user) return send(res, 401, { error: 'Sign in first' });
    if (user.role !== 'admin') return send(res, 403, { error: 'Admin only' });
  }
  if (obs.handleApi(req, res, url.pathname, send,
    { products: Object.keys(db.products).length, lastScanAt: db.lastScanAt })) return;

  if (parts[0] === 'api') {
    try {
      if (req.method === 'POST' && rateLimited(req.socket.remoteAddress || ''))
        return send(res, 429, { error: 'Too many requests' });
      if (parts[1] === 'config' && req.method === 'GET')
        return send(res, 200, { googleClientId: GOOGLE_CLIENT_ID || null });
      if (parts[1] === 'me' && req.method === 'GET')
        return send(res, 200, publicUser(user));
      if (parts[1] === 'auth' && parts[2] === 'google' && req.method === 'POST') {
        const b = await readBody(req);
        const profile = b.credential ? await verifyGoogleToken(b.credential) : null;
        if (!profile) return send(res, 401, { error: 'Google sign-in could not be verified' });
        let u = db.users.find(x => x.sub === profile.sub);
        if (!u) {
          u = { id: crypto.randomUUID(), sub: profile.sub, name: profile.name,
            email: profile.email, role: roleFor(profile.email),
            createdAt: new Date().toISOString() };
          db.users.push(u);
        } else { u.name = profile.name; u.email = profile.email; u.role = roleFor(u.email); }
        const token = crypto.randomBytes(24).toString('hex');
        db.sessions[token] = u.id;
        obs.event('sign_in', `sign-in: ${u.email} (${u.role})`); log('info', `sign-in (${u.role})`);
        save();
        res.writeHead(200, { 'Content-Type': 'application/json', ...SEC_HEADERS,
          'Set-Cookie': `deals_session=${token}; HttpOnly; Secure; Path=${cookiePath}; SameSite=Lax; Max-Age=${30 * 86400}` });
        return res.end(JSON.stringify(publicUser(u)));
      }
      if (parts[1] === 'auth' && parts[2] === 'logout' && req.method === 'POST') {
        const m = (req.headers.cookie || '').match(/deals_session=([a-f0-9]+)/);
        if (m) delete db.sessions[m[1]];
        save();
        res.writeHead(200, { 'Content-Type': 'application/json', ...SEC_HEADERS,
          'Set-Cookie': `deals_session=; HttpOnly; Secure; Path=${cookiePath}; Max-Age=0` });
        return res.end(JSON.stringify({ ok: true }));
      }
      if (parts[1] === 'prefs' && req.method === 'GET') {
        if (!user) return send(res, 401, { error: 'Sign in first' });
        return send(res, 200, { user: publicUser(user),
          prefs: db.prefs[user.id] || {}, adminDefaults: db.adminDefaults });
      }
      if (parts[1] === 'prefs' && req.method === 'PUT') {
        if (!user) return send(res, 401, { error: 'Sign in first' });
        const b = await readBody(req);
        if (b.fsn) return send(res, 200, { fsn: b.fsn, pref: setPref(user, String(b.fsn), b) });
        if (b.prefs && typeof b.prefs === 'object') {
          const out = {};
          for (const [fsn, patch] of Object.entries(b.prefs))
            out[fsn] = setPref(user, fsn, patch || {});
          return send(res, 200, { prefs: out });
        }
        return send(res, 400, { error: 'Expected {fsn, expectedPrice?, tracked?, uninterested?}' });
      }
      if (parts[1] === 'alerts' && req.method === 'GET') {
        if (!user) return send(res, 401, { error: 'Sign in first' });
        const mine = db.alerts.filter(a => a.userId === user.id).slice(-100).reverse();
        return send(res, 200, { alerts: mine,
          unseen: mine.filter(a => !a.seen).length });
      }
      if (parts[1] === 'alerts' && parts[2] === 'seen' && req.method === 'POST') {
        if (!user) return send(res, 401, { error: 'Sign in first' });
        const b = await readBody(req).catch(() => ({}));
        const ids = Array.isArray(b.ids) ? new Set(b.ids) : null;
        let marked = 0;
        for (const a of db.alerts)
          if (a.userId === user.id && !a.seen && (!ids || ids.has(a.id))) {
            a.seen = true; marked++;
          }
        save();
        return send(res, 200, { ok: true, marked });
      }
      if (parts[1] === 'alerts' && parts[2] === 'test-email' && req.method === 'POST') {
        if (!user) return send(res, 401, { error: 'Sign in first' });
        if (user.role !== 'admin') return send(res, 403, { error: 'Admin only' });
        if (!gmailConfigured())
          return send(res, 503, { error: 'Gmail env not set on this service ' +
            '(GMAIL_CLIENT_ID/SECRET/REFRESH_TOKEN)' });
        const res2 = await sendMail(user.email, 'Deals Scanner: test email',
          'Test email from Deals Scanner v2.4.\n\n' +
          'Daily price-alert digest runs at 17:30 IST to each user with ' +
          'unseen, un-emailed alerts.\n\n— Sagacious Projects (testing/draft POC)');
        return send(res, res2.sent ? 200 : 502,
          { ok: !!res2.sent, to: user.email, error: res2.error || null });
      }
      if (parts[1] === 'export' && req.method === 'GET') {
        if (!user) return send(res, 401, { error: 'Sign in first' });
        if (user.role !== 'admin') return send(res, 403, { error: 'Admin only' });
        // Backup of whole state minus session tokens (never exported).
        const { sessions, ...state } = db;
        res.writeHead(200, { 'Content-Type': 'application/json', ...SEC_HEADERS,
          'Content-Disposition': 'attachment; filename="deals-scanner-export-' +
            new Date().toISOString().slice(0, 10) + '.json"' });
        return res.end(JSON.stringify({ exportedAt: new Date().toISOString(),
          app: 'deals-scanner', version: 'v2.4', state }, null, 2));
      }
      if (parts[1] === 'portals' && req.method === 'GET')
        return send(res, 200, { portals: PORTALS, lastScanAt: db.lastScanAt,
          lastScanSource: db.lastScanSource,
          productCount: Object.keys(db.products).length });
      if (parts[1] === 'deals' && req.method === 'GET')
        return send(res, 200, dealsQuery(url, user));
      if (parts[1] === 'products' && parts[2] && req.method === 'GET') {
        const fsn = decodeURIComponent(parts[2]);
        const p = db.products[fsn];
        if (!p) return send(res, 404, { error: 'Product not found' });
        return send(res, 200, { product: withPrefs(analyse(p), user), history: db.history[fsn] || [] });
      }
      if (parts[1] === 'logs' && req.method === 'GET') {
        if (!user) return send(res, 401, { error: 'Sign in first' });
        if (user.role !== 'admin') return send(res, 403, { error: 'Admin only' });
        const limit = Math.min(Number(url.searchParams.get('limit') || 100), LOG_MAX);
        return send(res, 200, { logs: db.logs.slice(-limit).reverse() });
      }
      if (parts[1] === 'scan' && req.method === 'POST') {
        log('info', 'scan requested via API');
        return send(res, 200, await scan());
      }
      if (parts[1] === 'ingest' && req.method === 'POST') {
        if (!INGEST_TOKEN)
          log('warn', 'ingest accepted without INGEST_TOKEN (env unset) — set it to lock ingest');
        else {
          const given = Buffer.from(String(req.headers['x-ingest-token'] || ''));
          const want = Buffer.from(INGEST_TOKEN);
          if (given.length !== want.length || !crypto.timingSafeEqual(given, want))
            return send(res, 401, { error: 'Bad ingest token' });
        }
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
        checkDigest(); // catch up if we woke after 17:30 IST
        setInterval(checkDigest, 60 * 1000);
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

module.exports = { handle, init, analyse, ingestRows, scan, obs,
  sendMail, buildDigest, runDailyDigest, digestDue, istParts };

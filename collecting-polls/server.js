// Collecting Forms — zero-dependency Node server. (Repo/URL keep the
// collecting-polls name; polls were merged into forms, see migrate().)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const obs = require('./observability').createObservability('collecting-forms', { version: 'v1.2' });

const PORT = process.env.PORT || 3000;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-only-change-me';
const DATA_FILE = path.join(__dirname, 'data', 'polls.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return { polls: [], users: [], sessions: {}, forms: [] }; }
}
// Persistent storage: Neon Postgres (free tier) via its HTTP SQL API when
// DATABASE_URL is set; JSON file locally otherwise. Whole app state is one
// JSONB row — simple, durable across deploys/restarts, encrypted at rest
// by Neon, TLS in transit.
const DATABASE_URL = process.env.DATABASE_URL || '';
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
function save(db) {
  if (DATABASE_URL) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      neonQuery('INSERT INTO app_state (id, data) VALUES (1, $1::jsonb) ' +
        'ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data', [JSON.stringify(db)])
        .catch(e => console.error('DB save failed:', e.message));
    }, 150);
    return;
  }
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}
let db = load();
db.users ||= []; db.sessions ||= {}; db.forms ||= []; db.polls ||= []; db.groups ||= [];
// Merge polls into forms: a poll is a form with one radio question.
// Idempotent; runs on every load until polls is empty, then saved.
function seedPublic() {
  const mk = (id, title, options, days) => ({
    id, title, description: 'Public poll by Admin — vote and see live results.',
    questions: [{ text: title, type: 'radio', options }],
    endsAt: new Date(Date.now() + days * 864e5).toISOString(),
    voterMode: 'open', showStats: true, isPublic: true, perPage: 0,
    ownerId: 'admin', ownerName: 'Admin', ownerEmail: 'sagacious.projects@gmail.com',
    version: 1, history: [], responses: [], groupIds: [], invited: [],
    createdAt: new Date().toISOString(),
  });
  const seeds = [
    mk('public-cricket', 'Which team will win the next big cricket match?', ['India', 'Australia', 'England', 'Other'], 30),
    mk('public-tea-coffee', 'Tea or coffee to start the day?', ['Tea', 'Coffee', 'Neither'], 90),
    mk('public-wfh', 'Work from home or office?', ['Work from home', 'Office', 'Hybrid'], 90),
    mk('public-ai', 'Will AI replace most office jobs in 5 years?', ['Yes', 'No', 'Partly'], 60),
  ];
  for (const f of seeds) if (!db.forms.some(x => x.id === f.id)) db.forms.push(f);
}
function migrate() {
  db.users ||= []; db.sessions ||= {}; db.forms ||= []; db.polls ||= []; db.groups ||= [];
  if (!db.polls.length) return false;
  for (const poll of db.polls) {
    if (db.forms.some(f => f.id === poll.id)) continue;
    db.forms.push({
      id: poll.id, title: poll.title, description: poll.description || '',
      questions: [{ text: poll.title, type: 'radio', options: poll.options || [] }],
      targetGroup: poll.targetGroup || 'Everyone', tags: poll.tags || [],
      createdAt: poll.createdAt, endsAt: poll.endsAt,
      ownerId: poll.ownerId, ownerName: poll.ownerName, ownerEmail: poll.ownerEmail,
      voterMode: poll.voterMode || 'open', showStats: poll.showStats !== false,
      questionsPerPage: 0, version: poll.version || 1, history: poll.history || [],
      groupIds: [], invited: [], restrictToInvited: false,
      responses: (poll.votes || []).map(v => ({
        answers: [v.option], voterId: v.voterId, voterName: v.voterName || null,
        voterEmail: v.voterEmail || null, verified: !!v.verified,
        version: v.version || poll.version || 1,
        responseVersion: v.responseVersion || 1,
        history: (v.history || []).map(h => ({ answers: [h.option],
          responseVersion: h.responseVersion || 1, formVersion: h.formVersion || 1, at: h.at })),
        at: v.at,
      })),
    });
  }
  const n = db.polls.length;
  db.polls = [];
  console.log('Migration: merged', n, 'poll(s) into forms');
  return true;
}
migrate(); seedPublic(); save(db);
async function initDb() {
  if (!DATABASE_URL) { console.log('Storage: local JSON file'); return; }
  await neonQuery('CREATE TABLE IF NOT EXISTS app_state (id int PRIMARY KEY, data jsonb NOT NULL)');
  const res = await neonQuery('SELECT data FROM app_state WHERE id = 1');
  const row = res.rows?.[0];
  if (row?.data) { db = row.data; }
  migrate(); seedPublic(); save(db);
  console.log('Storage: Neon Postgres,', db.forms.length, 'forms,', db.groups.length, 'groups loaded');
}
// --- Mailer: email each response to the form creator via Gmail API ---
// Env: GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN
// (OAuth for sagacious.projects@gmail.com with gmail.send scope).
// Without them, messages are queued to data/outbox.json instead of sent.
async function sendMail(to, subject, text, attachment) {
  const { GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN } = process.env;
  if (!to) return { queued: true, reason: 'no recipient' };
  if (!GMAIL_CLIENT_ID || !GMAIL_CLIENT_SECRET || !GMAIL_REFRESH_TOKEN) {
    const outboxFile = path.join(__dirname, 'data', 'outbox.json');
    let outbox = []; try { outbox = JSON.parse(fs.readFileSync(outboxFile, 'utf8')); } catch {}
    outbox.push({ to, subject, text, at: new Date().toISOString() });
    fs.mkdirSync(path.dirname(outboxFile), { recursive: true });
    fs.writeFileSync(outboxFile, JSON.stringify(outbox, null, 2));
    console.log('Mail queued (Gmail not configured):', subject, '->', to);
    return { queued: true };
  }
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: GMAIL_CLIENT_ID, client_secret: GMAIL_CLIENT_SECRET,
      refresh_token: GMAIL_REFRESH_TOKEN, grant_type: 'refresh_token' }),
  });
  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) {
    console.error('Gmail token refresh failed', tokenRes.status, JSON.stringify(tokenData));
    return { sent: false, error: tokenData.error || 'token refresh failed' };
  }
  const access_token = tokenData.access_token;
  let mime;
  if (attachment) {
    const boundary = 'cf_' + Date.now();
    mime = `From: Sagacious Projects <sagacious.projects@gmail.com>\r\nTo: ${to}\r\nSubject: ${subject}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n--${boundary}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}\r\n--${boundary}\r\nContent-Type: text/csv; name="${attachment.filename}"\r\nContent-Disposition: attachment; filename="${attachment.filename}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(attachment.content).toString('base64')}\r\n--${boundary}--`;
  } else {
    mime = `From: Sagacious Projects <sagacious.projects@gmail.com>\r\nTo: ${to}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}`;
  }
  const raw = Buffer.from(mime).toString('base64url');
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST', headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw }),
  });
  if (!r.ok) { const txt = await r.text(); console.error('Gmail send failed', r.status, txt); return { sent: false, error: txt }; }
  console.log('Gmail sent:', subject, '->', to);
  return { sent: true };
}

// --- Auth helpers (Google Sign-In, name + email) ---
function sessionUser(req) {
  const cookie = req.headers.cookie || '';
  const m = cookie.match(/session=([a-f0-9]+)/);
  if (!m) return null;
  const userId = db.sessions[m[1]];
  return db.users.find(u => u.id === userId) || null;
}
async function verifyGoogleToken(credential) {
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential));
  if (!r.ok) return null;
  const info = await r.json();
  if (GOOGLE_CLIENT_ID && info.aud !== GOOGLE_CLIENT_ID) return null;
  if (!info.sub || !info.name) return null;
  // Keep name + email (email is where form responses are sent to the creator),
  // plus Google's subject id to recognise returning users.
  return { sub: info.sub, name: info.name, email: info.email || null };
}

// Allow only simple formatting tags in rich-text (long) answers.
function sanitizeHtml(html) {
  let out = String(html || '').slice(0, 30000);
  out = out.replace(/<!--[\s\S]*?-->/g, '');
  out = out.replace(/<\/?(script|style|iframe|object|embed|form|input|button|link|meta|title|head|svg|math|video|audio|source)[^>]*>/gi, '');
  const allowed = ['b','strong','i','em','u','s','ul','ol','li','p','br','div','span','a',
    'h1','h2','h3','h4','blockquote','pre','code','hr','table','thead','tbody','tr','th','td','img','sub','sup'];
  out = out.replace(/<(\/?)([a-z][a-z0-9]*)(\s[^>]*)?>/gi, (m, slash, tag, attrs) => {
    tag = tag.toLowerCase();
    if (!allowed.includes(tag)) return '';
    if (slash) return `</${tag}>`;
    attrs = attrs || '';
    if (tag === 'a') {
      const href = attrs.match(/href\s*=\s*"([^"]+)"/i) || attrs.match(/href\s*=\s*'([^']+)'/i);
      return href && /^https?:\/\//i.test(href[1])
        ? `<a href="${href[1].replace(/"/g,'')}" target="_blank" rel="noopener">` : '<a>';
    }
    if (tag === 'img') {
      const src = attrs.match(/src\s*=\s*"([^"]+)"/i) || attrs.match(/src\s*=\s*'([^']+)'/i);
      return src && /^https?:\/\//i.test(src[1])
        ? `<img src="${src[1].replace(/"/g,'')}" alt="" style="max-width:100%">` : '';
    }
    // Keep only safe inline styles (alignment, weight, style, decoration, size).
    const style = attrs.match(/style\s*=\s*"([^"]+)"/i);
    let keep = '';
    if (style) {
      const safe = style[1].split(';').map(s => s.trim()).filter(s =>
        /^(text-align|font-weight|font-style|text-decoration|font-size|margin-left|padding-left)\s*:/i.test(s) &&
        !/url|expression|javascript/i.test(s));
      if (safe.length) keep = ` style="${safe.join('; ')}"`;
    }
    return `<${tag}${keep}>`;
  });
  return out;
}
const stripHtml = (html) => String(html || '')
  .replace(/<li>/gi, '\n- ').replace(/<br\/?>|<\/p>|<\/div>/gi, '\n')
  .replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&amp;/g, '&').trim();
const isOpen = (p) => Date.now() < new Date(p.endsAt).getTime();
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-store, no-cache, must-revalidate',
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
  const key = ip + '|' + req.url.split('?')[0].replace(/\/[a-f0-9]{8}(\/|$)/, '/:id$1');
  const arr = (hits.get(key) || []).filter(ts => now - ts < windowMs);
  arr.push(now); hits.set(key, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > limit;
}
const server = http.createServer(async (req, res) => {
  obs.track(req, res);
  if (req.method === 'POST' && rateLimited(req, 30, 60_000))
    return send(res, 429, { error: 'Too many requests — please wait a minute' });
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split('/').filter(Boolean);

  // ---- API ----
  if (obs.handleApi(req, res, url.pathname, send)) return;
  if (url.pathname === '/api/config') return send(res, 200, { googleClientId: GOOGLE_CLIENT_ID || null });
  if (url.pathname === '/api/me') {
    const u = sessionUser(req);
    return send(res, 200, u ? { name: u.name, email: u.email } : null);
  }
  if (url.pathname === '/api/auth/google' && req.method === 'POST') {
    const b = await readBody(req);
    const profile = b.credential ? await verifyGoogleToken(b.credential) : null;
    if (!profile) return send(res, 401, { error: 'Google sign-in could not be verified' });
    let user = db.users.find(u => u.sub === profile.sub);
    if (!user) { user = { id: crypto.randomUUID(), sub: profile.sub, name: profile.name, email: profile.email, createdAt: new Date().toISOString() }; db.users.push(user); }
    else { user.name = profile.name; user.email = profile.email; }
    const token = crypto.randomBytes(24).toString('hex');
    db.sessions[token] = user.id; save(db);
    obs.event('sign_in', `sign-in: ${user.email}`);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `session=${token}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=${30*86400}` });
    return res.end(JSON.stringify({ name: user.name, email: user.email }));
  }
  if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
    const m = (req.headers.cookie || '').match(/session=([a-f0-9]+)/);
    if (m) delete db.sessions[m[1]];
    save(db);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'session=; HttpOnly; Secure; Path=/; Max-Age=0' });
    return res.end(JSON.stringify({ ok: true }));
  }
  if (url.pathname === '/api/feedback' && req.method === 'POST') {
    const b = await readBody(req);
    if (!b.email || !b.message) return send(res, 400, { error: 'Email and message required' });
    const result = await sendMail('sagacious.projects@gmail.com',
      'Collecting Forms feedback from ' + b.email, b.message + '\n\n— ' + b.email);
    return send(res, result.sent ? 200 : 502, result);
  }
  if (url.pathname === '/api/mailtest' && req.method === 'POST') {
    const u = sessionUser(req);
    if (!u) return send(res, 401, { error: 'Sign in first' });
    const result = await sendMail(u.email, 'Collecting Forms test email',
      'This is a test from Collecting Forms. Response emails are working.\n\n— Collecting Forms');
    return send(res, 200, result);
  }
  // Polls merged into forms; old API kept as empty stub for compat.
  if (parts[0] === 'api' && parts[1] === 'polls') {
    if (req.method === 'GET' && parts.length === 2) return send(res, 200, []);
    return send(res, 404, { error: 'Polls are now forms — use /api/forms' });
  }

  // ---- Groups (creator-managed audiences) ----
  if (parts[0] === 'api' && parts[1] === 'groups') {
    const user = sessionUser(req);
    if (!user) return send(res, 401, { error: 'Sign in with Google to manage groups' });
    const cleanMembers = (arr) => {
      const seen = new Set(), out = [];
      for (const m of arr || []) {
        const email = String(m?.email || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seen.has(email)) continue;
        seen.add(email);
        out.push({ name: String(m?.name || '').trim().slice(0, 120), email });
      }
      return out.slice(0, 1000);
    };
    const pubGroup = (g) => ({ id: g.id, name: g.name, members: g.members || [] });
    if (req.method === 'GET' && parts.length === 2)
      return send(res, 200, db.groups.filter(g => g.ownerId === user.id).map(pubGroup));
    if (req.method === 'POST' && parts.length === 2) {
      const b = await readBody(req);
      if (!b.name?.trim()) return send(res, 400, { error: 'Group name is required' });
      const group = { id: crypto.randomBytes(4).toString('hex'),
        name: b.name.trim().slice(0, 120), ownerId: user.id, ownerEmail: user.email,
        members: cleanMembers(b.members), createdAt: new Date().toISOString() };
      db.groups.push(group); save(db);
      return send(res, 201, pubGroup(group));
    }
    const group = db.groups.find(g => g.id === parts[2] && g.ownerId === user.id);
    if (!group) return send(res, 404, { error: 'Group not found' });
    if (req.method === 'PUT' && parts.length === 3) {
      const b = await readBody(req);
      if (b.name?.trim()) group.name = b.name.trim().slice(0, 120);
      if (Array.isArray(b.members)) group.members = cleanMembers(b.members);
      save(db);
      return send(res, 200, pubGroup(group));
    }
    if (req.method === 'DELETE' && parts.length === 3) {
      db.groups = db.groups.filter(g => g.id !== group.id); save(db);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && parts[3] === 'import') {
      const b = await readBody(req);
      const rows = String(b.csv || '').split(/\r?\n/).map(line => {
        const cells = line.split(',').map(c => c.trim().replace(/^"|"$/g, ''));
        if (cells.length >= 2) return { name: cells[0], email: cells[1] };
        return { name: '', email: cells[0] };
      }).filter(m => m.email && !/^email$/i.test(m.email));
      const before = (group.members || []).length;
      group.members = cleanMembers([...(group.members || []), ...rows]);
      save(db);
      return send(res, 200, { ...pubGroup(group), added: group.members.length - before });
    }
    return send(res, 404, { error: 'Not found' });
  }

  if (parts[0] === 'api' && parts[1] === 'forms') {
    const publicForm = (f, req) => {
      const u = req ? sessionUser(req) : null;
      const isOwner = !!(u && (f.ownerId === u.id || (f.ownerEmail && u.email && f.ownerEmail.toLowerCase() === u.email.toLowerCase())));
      return {
        id: f.id, title: f.title, description: f.description,
        targetGroup: f.targetGroup, questions: f.questions,
        createdAt: f.createdAt, endsAt: f.endsAt, open: isOpen(f),
        totalResponses: f.responses.length, ownerName: f.ownerName || null,
        voterMode: f.voterMode || 'open', isOwner, questionsPerPage: f.questionsPerPage || 0, version: f.version || 1,
        showStats: f.showStats !== false, restrictToInvited: !!f.restrictToInvited,
        groupIds: isOwner ? (f.groupIds || []) : undefined,
        invited: isOwner ? (f.invited || []) : undefined,
    isPublic: !!f.isPublic, participated: !!(u && f.responses.some(r => (r.voterEmail && u.email && r.voterEmail.toLowerCase() === u.email.toLowerCase()))),
    myAnswers: u ? (f.responses.find(r => r.voterEmail && u.email && r.voterEmail.toLowerCase() === u.email.toLowerCase())?.answers ?? null) : null,
        // Radio tallies are public; free-text answers only for the owner.
        tallies: f.questions.map((q, qi) => (f.questions.length === 1 && q.type === 'radio' &&
            f.showStats === false && !isOwner && isOpen(f)) ? q.options.map(() => null)
          : q.type === 'radio'
          ? q.options.map((_, oi) => f.responses.filter(r => r.answers[qi] === oi).length)
          : q.type === 'checkbox'
          ? q.options.map((_, oi) => f.responses.filter(r => Array.isArray(r.answers[qi]) && r.answers[qi].includes(oi)).length)
          : null),
        responses: isOwner ? f.responses.map(r => ({
          voterName: r.voterName, voterEmail: r.voterEmail, verified: r.verified,
          answers: r.answers, at: r.at, version: r.version || 1,
          responseVersion: r.responseVersion || 1 })) : undefined,
      };
    };
    const audience = (user, b) => {
      const groupIds = Array.isArray(b.groupIds) ? b.groupIds.map(String) : [];
      const owned = db.groups.filter(g => g.ownerId === user.id && groupIds.includes(g.id));
      const seen = new Set(), invited = [];
      for (const g of owned) for (const m of g.members || []) {
        if (seen.has(m.email)) continue;
        seen.add(m.email); invited.push({ name: m.name || '', email: m.email });
      }
      return { groupIds: owned.map(g => g.id), invited };
    };
    const formLink = (req, id) => {
      const host = req.headers.host || 'collecting-polls.onrender.com';
      return `${/^(localhost|127\.)/.test(host) ? 'http' : 'https'}://${host}/?form=${id}`;
    };
    if (req.method === 'GET' && parts.length === 2) {
      let forms = db.forms.map(f => publicForm(f, req));
      if (url.searchParams.get('mine') === '1') forms = forms.filter(f => f.isOwner);
      return send(res, 200, forms.reverse());
    }
    if (req.method === 'POST' && parts.length === 2) {
      const user = sessionUser(req);
      if (!user) return send(res, 401, { error: 'Sign in with Google to create a form' });
      const b = await readBody(req);
      if (!b.title?.trim()) return send(res, 400, { error: 'Title is required' });
      const questions = (b.questions || []).map(q => ({
        text: String(q.text || '').trim().slice(0, 500),
        type: ['radio','checkbox','short','long'].includes(q.type) ? q.type : 'short',
        options: (q.options || []).map(o => String(o).trim()).filter(Boolean).slice(0, 10),
      })).filter(q => q.text);
      if (!questions.length) return send(res, 400, { error: 'Add at least one question' });
      for (const q of questions)
        if ((q.type === 'radio' || q.type === 'checkbox') && q.options.length < 2)
          return send(res, 400, { error: `Question "${q.text.slice(0,40)}" needs at least 2 options (max 10)` });
      let endsAt;
      if (b.endsAt) endsAt = new Date(b.endsAt);
      else if (b.customHours) endsAt = new Date(Date.now() + Number(b.customHours) * 3600e3);
      else endsAt = new Date(Date.now() + Math.min(10, Math.max(1, Number(b.durationDays) || 1)) * 86400e3);
      if (isNaN(endsAt) || endsAt <= new Date()) return send(res, 400, { error: 'End time must be in the future' });
      const form = {
        id: crypto.randomUUID().slice(0, 8), title: b.title.trim(),
        description: (b.description || '').trim(), questions,
        targetGroup: (b.targetGroup || 'Everyone').trim(),
        createdAt: new Date().toISOString(), endsAt: endsAt.toISOString(),
        responses: [], ownerId: user.id, ownerName: user.name, ownerEmail: user.email,
        voterMode: b.voterMode === 'google' ? 'google' : 'open',
        questionsPerPage: [1,2,3,4,5].includes(Number(b.questionsPerPage)) ? Number(b.questionsPerPage) : 0, version: 1,
        showStats: b.showStats !== false, emailMode: b.emailMode === 'instant' ? 'instant' : 'final', restrictToInvited: !!b.restrictToInvited,
        ...audience(user, b),
      };
      db.forms.push(form); save(db);
      for (const m of form.invited)
        sendMail(m.email, `You're invited: ${form.title}`,
          `Hi${m.name ? ' ' + m.name : ''},\n\n${user.name} invited you to fill the form "${form.title}".\n\n` +
          `Open it here: ${formLink(req, form.id)}\n` +
          `Please respond by ${new Date(form.endsAt).toLocaleString()}.\n\n— Collecting Forms`)
          .catch(e => console.error('sendMail error', e));
      return send(res, 201, publicForm(form, req));
    }
    const form = db.forms.find(f => f.id === parts[2]);
    if (!form) return send(res, 404, { error: 'Form not found' });
    if (req.method === 'GET' && parts.length === 3) return send(res, 200, publicForm(form, req));
    if (req.method === 'PUT' && parts.length === 3) {
      const user = sessionUser(req);
      if (!user || (form.ownerId !== user.id && form.ownerEmail?.toLowerCase() !== user.email?.toLowerCase())) return send(res, 403, { error: 'Only the creator can edit this form' });
      const b = await readBody(req);
      if (!b.title?.trim()) return send(res, 400, { error: 'Title is required' });
      const questions = (b.questions || []).map(q => ({
        text: String(q.text || '').trim().slice(0, 500),
        type: ['radio','checkbox','short','long'].includes(q.type) ? q.type : 'short',
        options: (q.options || []).map(o => String(o).trim()).filter(Boolean).slice(0, 10),
      })).filter(q => q.text);
      if (!questions.length) return send(res, 400, { error: 'Add at least one question' });
      form.history = form.history || [];
      form.history.push({ version: form.version || 1, title: form.title,
        questions: form.questions, endsAt: form.endsAt, at: new Date().toISOString() });
      form.title = b.title.trim(); form.description = (b.description || '').trim();
      form.questions = questions;
      if (b.endsAt) form.endsAt = new Date(b.endsAt).toISOString();
      form.voterMode = b.voterMode === 'google' ? 'google' : 'open';
      form.questionsPerPage = [1,2,3,4,5].includes(Number(b.questionsPerPage)) ? Number(b.questionsPerPage) : 0;
      form.showStats = b.showStats !== false;
      form.restrictToInvited = !!b.restrictToInvited;
      if (Array.isArray(b.groupIds)) Object.assign(form, audience(user, b));
      form.version = (form.version || 1) + 1;
      save(db);
      return send(res, 200, publicForm(form, req));
    }
    if (req.method === 'POST' && parts[3] === 'duplicate') {
      const user = sessionUser(req);
      if (!user || (form.ownerId !== user.id && form.ownerEmail?.toLowerCase() !== user.email?.toLowerCase()))
        return send(res, 403, { error: 'Only the creator can duplicate' });
      const copy = { ...form, id: crypto.randomBytes(4).toString('hex'),
        title: form.title + ' (copy)', responses: [], version: 1, history: [],
        createdAt: new Date().toISOString(),
        endsAt: new Date(Date.now() + 7 * 864e5).toISOString() };
      db.forms.push(copy); save(db);
      return send(res, 201, publicForm(copy, req));
    }
    if (req.method === 'POST' && parts[3] === 'close') {
      const user = sessionUser(req);
      if (!user || (form.ownerId !== user.id && form.ownerEmail?.toLowerCase() !== user.email?.toLowerCase()))
        return send(res, 403, { error: 'Only the creator can close' });
      form.endsAt = new Date().toISOString(); save(db);
      return send(res, 200, publicForm(form, req));
    }
    if (req.method === 'POST' && parts[3] === 'remind') {
      const user = sessionUser(req);
      if (!user || (form.ownerId !== user.id && form.ownerEmail?.toLowerCase() !== user.email?.toLowerCase()))
        return send(res, 403, { error: 'Only the creator can send reminders' });
      const responded = new Set(form.responses.map(r => (r.voterEmail || '').toLowerCase()));
      const pending = (form.invited || []).filter(m => !responded.has(m.email.toLowerCase()));
      for (const m of pending)
        sendMail(m.email, `Reminder: ${form.title}`,
          `Hi${m.name ? ' ' + m.name : ''},\n\nA gentle reminder to fill the form "${form.title}"` +
          ` from ${user.name}.\n\nOpen it here: ${formLink(req, form.id)}\n` +
          `Please respond by ${new Date(form.endsAt).toLocaleString()}.\n\n— Collecting Forms`)
          .catch(e => console.error('sendMail error', e));
      return send(res, 200, { reminded: pending.length });
    }
    if (req.method === 'POST' && parts[3] === 'respond') {
      if (!isOpen(form)) return send(res, 400, { error: 'This form has closed' });
      const b = await readBody(req);
      const user = sessionUser(req);
      if (user && form.ownerId === user.id)
        return send(res, 403, { error: 'You created this form — share its link instead of filling it.' });
      if (form.restrictToInvited) {
        if (!user) return send(res, 401, { error: 'This form is for invited people only — sign in with Google.' });
        if (!(form.invited || []).some(m => m.email.toLowerCase() === (user.email || '').toLowerCase()))
          return send(res, 403, { error: 'Your email is not on the invited list for this form.' });
      }
      let voterName = null, voterEmail = null, verified = false;
      if (form.voterMode === 'google') {
        if (!user) return send(res, 401, { error: 'This form requires Google sign-in.' });
        voterName = user.name; voterEmail = user.email; verified = true;
      } else if (b.identityChoice === 'account') {
        if (!user) return send(res, 401, { error: 'Sign in first, or choose anonymous/email.' });
        voterName = user.name; voterEmail = user.email; verified = true;
      } else if (b.identityChoice === 'anonymous') {
      }
      else if (b.voterEmail) {
        voterEmail = String(b.voterEmail).trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(voterEmail))
          return send(res, 400, { error: 'Please enter a valid email, or submit anonymously.' });
      }
      const voterId = String(b.voterId || '').slice(0, 64);
      if (!voterId) return send(res, 400, { error: 'voterId required' });
      const existingResp = form.responses.find(r => (voterEmail && r.voterEmail === voterEmail) ||
        (b.edit && r.voterId === voterId));
      if (existingResp && !b.edit)
        return send(res, 409, { error: 'You already submitted — use Edit response to change it' });
      const answers = form.questions.map((q, i) => {
        const a = (b.answers || [])[i];
        if (q.type === 'radio') {
          const n = Number(a);
          return (n >= 0 && n < q.options.length) ? n : null;
        }
        if (q.type === 'checkbox') {
          return (Array.isArray(a) ? a : []).map(Number)
            .filter(n => n >= 0 && n < q.options.length);
        }
        return q.type === 'long' ? sanitizeHtml(a) : String(a || '').trim().slice(0, 200);
      });
      if (answers.some((a, i) => form.questions[i].type === 'radio' && a === null))
        return send(res, 400, { error: 'Please answer every multiple-choice question' });
      if (existingResp && b.edit) {
        existingResp.history = existingResp.history || [];
        existingResp.history.push({ answers: existingResp.answers,
          responseVersion: existingResp.responseVersion || 1,
          formVersion: existingResp.version || 1, at: existingResp.at });
        existingResp.answers = answers;
        existingResp.responseVersion = (existingResp.responseVersion || 1) + 1;
        existingResp.version = form.version || 1;
        existingResp.at = new Date().toISOString();
        save(db);
        const lines = form.questions.map((q, i) =>
          `${i+1}. ${q.text}\n   → ${q.type === 'radio' ? q.options[answers[i]] : q.type === 'checkbox' ? answers[i].map(n => q.options[n]).join(', ') : q.type === 'long' ? stripHtml(answers[i]) : (answers[i] || '(blank)')}`).join('\n\n');
        if (!form.isPublic && form.emailMode === 'instant') sendMail(form.ownerEmail, `Response updated (response v${existingResp.responseVersion}): ${form.title}`,
          `${voterName || voterEmail || 'A respondent'} updated their response to "${form.title}" ` +
          `(form version ${form.version || 1}, response version ${existingResp.responseVersion}).\n\n${lines}\n\n— Collecting Forms`).catch(() => {});
        return send(res, 200, publicForm(form, req));
      }
      form.responses.push({ answers, voterId, voterName, voterEmail, verified, version: form.version || 1, responseVersion: 1, history: [], at: new Date().toISOString() });
      save(db);
      const lines = form.questions.map((q, i) =>
        `${i+1}. ${q.text}\n   → ${q.type === 'radio' ? q.options[answers[i]] : q.type === 'checkbox' ? answers[i].map(n => q.options[n]).join(', ') : q.type === 'long' ? (stripHtml(answers[i]) || '(blank)') : (answers[i] || '(blank)')}`).join('\n');
      if (!form.isPublic && form.emailMode === 'instant') sendMail(form.ownerEmail, `New form response: ${form.title}`,
        `Someone just filled your form "${form.title}" (version ${form.version || 1}).\n\n` +
        `Respondent: ${voterName || 'Anonymous'}${voterEmail ? ' <' + voterEmail + '>' : ''}${verified ? ' (Google verified)' : voterEmail ? ' (email entered manually)' : ''}\n\n${lines}\n\n` +
        `Total responses so far: ${form.responses.length}\nForm ends: ${new Date(form.endsAt).toLocaleString()}\n\n— Collecting Forms`)
        .catch(e => console.error('sendMail error', e));
      return send(res, 200, publicForm(form, req));
    }
    if (req.method === 'GET' && parts[3] === 'export.csv') {
      const user = sessionUser(req);
      if (!user || (form.ownerId !== user.id && form.ownerEmail?.toLowerCase() !== user.email?.toLowerCase())) return send(res, 403, { error: 'Only the form creator can export responses' });
      const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const rows = [['voter_name','voter_email','verified','at', ...form.questions.map(q => q.text)],
        ...form.responses.map(r => [r.voterName || 'Anonymous', r.voterEmail || '', r.verified ? 'google' : '', r.at,
          ...form.questions.map((q, i) => q.type === 'radio' ? q.options[r.answers[i]] : q.type === 'checkbox' ? (r.answers[i]||[]).map(n => q.options[n]).join('; ') : q.type === 'long' ? stripHtml(r.answers[i]) : r.answers[i])])];
      return send(res, 200, rows.map(r => r.map(esc).join(',')).join('\n'), 'text/csv');
    }
  }

  // ---- Static ----
  const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const filePath = path.join(PUBLIC_DIR, path.normalize(file));
  if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    return send(res, 200, fs.readFileSync(filePath), MIME[path.extname(filePath)] || 'text/plain');
  }
  send(res, 404, { error: 'Not found' });
});


function formCsv(form) {
  const esc = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const head = ['Submitted at','Name','Email','Verified','Form version','Response version',
    ...form.questions.map((q,i) => `Q${i+1}. ${q.text}`)];
  const rows = form.responses.map(r => [r.at, r.voterName || '', r.voterEmail || '',
    r.verified ? 'yes' : 'no', r.version || 1, r.responseVersion || 1,
    ...form.questions.map((q,i) => { const a = r.answers[i];
      return q.type === 'radio' ? q.options[a] : q.type === 'checkbox' ? (a||[]).map(n=>q.options[n]).join('; ') : q.type === 'long' ? stripHtml(a||'') : (a||''); })]);
  return [head, ...rows].map(r => r.map(esc).join(',')).join('\n');
}
async function sendFinalSummaries() {
  for (const form of db.forms) {
    if (form.isPublic || form.finalEmailSent || form.emailMode === 'instant') continue;
    if (new Date(form.endsAt) > new Date()) continue;
    form.finalEmailSent = true; save(db);
    await sendMail(form.ownerEmail, `Final results: ${form.title}`,
      `"${form.title}" has ended with ${form.responses.length} response(s).\n` +
      `The full export is attached as CSV (opens in Excel).\n\n— Collecting Forms`,
      { filename: form.title.replace(/[^a-z0-9]+/gi,'-') + '-responses.csv', content: formCsv(form) });
  }
}
setInterval(sendFinalSummaries, 10 * 60 * 1000);

initDb().catch(e => console.error('DB init failed:', e.message))
  .finally(() => { sendFinalSummaries(); server.listen(PORT, () => console.log(`Collecting Forms running on http://localhost:${PORT}`)); });

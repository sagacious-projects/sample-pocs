// Poll app — zero-dependency Node server.
// Data is stored in data/polls.json (swap for a real DB for production).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-only-change-me';
const DATA_FILE = path.join(__dirname, 'data', 'polls.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return { polls: [], users: [], sessions: {} }; }
}
function save(db) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}
let db = load();
db.users ||= []; db.sessions ||= {};
// --- Auth helpers (Google Sign-In, name only) ---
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
  // We only keep the name (and Google's subject id to recognise returning users).
  return { sub: info.sub, name: info.name };
}

const isOpen = (p) => Date.now() < new Date(p.endsAt).getTime();
function publicPoll(p) {
  const counts = p.options.map((_, i) => p.votes.filter(v => v.option === i).length);
  return {
    id: p.id, title: p.title, description: p.description,
    options: p.options, targetGroup: p.targetGroup, tags: p.tags,
    createdAt: p.createdAt, endsAt: p.endsAt, open: isOpen(p),
    totalVotes: p.votes.length, counts, ownerName: p.ownerName || null,
  };
}

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type });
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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split('/').filter(Boolean);

  // ---- API ----
  if (url.pathname === '/api/config') return send(res, 200, { googleClientId: GOOGLE_CLIENT_ID || null });
  if (url.pathname === '/api/me') {
    const u = sessionUser(req);
    return send(res, 200, u ? { name: u.name } : null);
  }
  if (url.pathname === '/api/auth/google' && req.method === 'POST') {
    const b = await readBody(req);
    const profile = b.credential ? await verifyGoogleToken(b.credential) : null;
    if (!profile) return send(res, 401, { error: 'Google sign-in could not be verified' });
    let user = db.users.find(u => u.sub === profile.sub);
    if (!user) { user = { id: crypto.randomUUID(), sub: profile.sub, name: profile.name, createdAt: new Date().toISOString() }; db.users.push(user); }
    else user.name = profile.name;
    const token = crypto.randomBytes(24).toString('hex');
    db.sessions[token] = user.id; save(db);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30*86400}` });
    return res.end(JSON.stringify({ name: user.name }));
  }
  if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
    const m = (req.headers.cookie || '').match(/session=([a-f0-9]+)/);
    if (m) delete db.sessions[m[1]];
    save(db);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'session=; HttpOnly; Path=/; Max-Age=0' });
    return res.end(JSON.stringify({ ok: true }));
  }
  if (parts[0] === 'api' && parts[1] === 'polls') {
    if (req.method === 'GET' && parts.length === 2) {
      let polls = db.polls.map(publicPoll);
      const group = url.searchParams.get('group');
      const status = url.searchParams.get('status'); // open | closed
      if (group) polls = polls.filter(p => p.targetGroup.toLowerCase().includes(group.toLowerCase()));
      if (status === 'open') polls = polls.filter(p => p.open);
      if (status === 'closed') polls = polls.filter(p => !p.open);
      if (url.searchParams.get('mine') === '1') {
        const u = sessionUser(req);
        const mine = new Set(db.polls.filter(p => u && p.ownerId === u.id).map(p => p.id));
        polls = polls.filter(p => mine.has(p.id));
      }
      return send(res, 200, polls.reverse());
    }

    if (req.method === 'POST' && parts.length === 2) {
      const user = sessionUser(req);
      if (!user) return send(res, 401, { error: 'Sign in with Google to create a poll' });
      const b = await readBody(req);
      const options = (b.options || []).map(s => String(s).trim()).filter(Boolean);
      if (!b.title?.trim()) return send(res, 400, { error: 'Title is required' });
      if (options.length < 2) return send(res, 400, { error: 'At least 2 options are required' });

      // Duration: preset days (1–10), custom hours, or explicit end datetime.
      let endsAt;
      if (b.endsAt) endsAt = new Date(b.endsAt);
      else if (b.customHours) endsAt = new Date(Date.now() + Number(b.customHours) * 3600e3);
      else {
        const days = Math.min(10, Math.max(1, Number(b.durationDays) || 1));
        endsAt = new Date(Date.now() + days * 86400e3);
      }
      if (isNaN(endsAt) || endsAt <= new Date()) return send(res, 400, { error: 'End time must be in the future' });

      const poll = {
        id: crypto.randomUUID().slice(0, 8),
        title: b.title.trim(),
        description: (b.description || '').trim(),
        options,
        targetGroup: (b.targetGroup || 'Everyone').trim(),
        tags: (b.tags || []).map(s => String(s).trim()).filter(Boolean),
        createdAt: new Date().toISOString(),
        endsAt: endsAt.toISOString(),
        votes: [], ownerId: user.id, ownerName: user.name,
      };
      db.polls.push(poll); save(db);
      return send(res, 201, publicPoll(poll));
    }

    const poll = db.polls.find(p => p.id === parts[2]);
    if (!poll) return send(res, 404, { error: 'Poll not found' });

    if (req.method === 'GET' && parts.length === 3) return send(res, 200, publicPoll(poll));

    if (req.method === 'POST' && parts[3] === 'vote') {
      if (!isOpen(poll)) return send(res, 400, { error: 'This poll has closed' });
      const b = await readBody(req);
      const option = Number(b.option);
      if (!(option >= 0 && option < poll.options.length)) return send(res, 400, { error: 'Invalid option' });
      const voterId = String(b.voterId || '').slice(0, 64);
      if (!voterId) return send(res, 400, { error: 'voterId required' });
      if (poll.votes.some(v => v.voterId === voterId)) return send(res, 409, { error: 'You already voted on this poll' });
      poll.votes.push({
        option, voterId,
        segment: { ageGroup: b.ageGroup || null, location: b.location || null },
        at: new Date().toISOString(),
      });
      save(db);
      return send(res, 200, publicPoll(poll));
    }

    if (req.method === 'GET' && parts[3] === 'export.csv') {
      const rows = [['option', 'votes', 'percent']];
      const pub = publicPoll(poll);
      poll.options.forEach((o, i) => rows.push([
        `"${o.replace(/"/g, '""')}"`, pub.counts[i],
        pub.totalVotes ? Math.round(pub.counts[i] / pub.totalVotes * 100) : 0,
      ]));
      return send(res, 200, rows.map(r => r.join(',')).join('\n'), 'text/csv');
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

server.listen(PORT, () => console.log(`Poll app running on http://localhost:${PORT}`));

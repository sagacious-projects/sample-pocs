// Poll app — zero-dependency Node server.
// Data is stored in data/polls.json (swap for a real DB for production).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data', 'polls.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return { polls: [] }; }
}
function save(db) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}
let db = load();

const isOpen = (p) => Date.now() < new Date(p.endsAt).getTime();
function publicPoll(p) {
  const counts = p.options.map((_, i) => p.votes.filter(v => v.option === i).length);
  return {
    id: p.id, title: p.title, description: p.description,
    options: p.options, targetGroup: p.targetGroup, tags: p.tags,
    createdAt: p.createdAt, endsAt: p.endsAt, open: isOpen(p),
    totalVotes: p.votes.length, counts,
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
  if (parts[0] === 'api' && parts[1] === 'polls') {
    if (req.method === 'GET' && parts.length === 2) {
      let polls = db.polls.map(publicPoll);
      const group = url.searchParams.get('group');
      const status = url.searchParams.get('status'); // open | closed
      if (group) polls = polls.filter(p => p.targetGroup.toLowerCase().includes(group.toLowerCase()));
      if (status === 'open') polls = polls.filter(p => p.open);
      if (status === 'closed') polls = polls.filter(p => !p.open);
      return send(res, 200, polls.reverse());
    }

    if (req.method === 'POST' && parts.length === 2) {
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
        votes: [],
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

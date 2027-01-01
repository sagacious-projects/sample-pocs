const voterId = localStorage.voterId ||= crypto.randomUUID();
const voted = JSON.parse(localStorage.voted || '{}');
const $ = (s) => document.querySelector(s);

$('#addOpt').onclick = () => {
  const n = document.querySelectorAll('.opt').length + 1;
  const label = document.createElement('label');
  label.innerHTML = `Option ${n} <input class="opt">`;
  $('#options').appendChild(label);
};
$('#duration').onchange = (e) => {
  $('#customHoursWrap').hidden = e.target.value !== 'customHours';
  $('#endsAtWrap').hidden = e.target.value !== 'endsAt';
};

$('#create').onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const body = {
    title: f.get('title'), description: f.get('description'),
    options: [...document.querySelectorAll('.opt')].map(i => i.value),
    targetGroup: f.get('targetGroup') || 'Everyone',
    tags: (f.get('tags') || '').split(','), voterMode: f.get('voterMode'),
  };
  const d = f.get('duration');
  if (d === 'customHours') body.customHours = Number(f.get('customHours'));
  else if (d === 'endsAt') body.endsAt = new Date(f.get('endsAt')).toISOString();
  else body.durationDays = Number(d);

  const r = await fetch('/api/polls', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) { $('#createErr').textContent = data.error; return; }
  e.target.reset(); toast('🎉 Poll posted! Share it with your group.'); load(); };

async function vote(id, option, emailEl) {
  const r = await fetch(`/api/polls/${id}/vote`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ option, voterId, voterEmail: emailEl?.value?.trim() || null }),
  });
  const data = await r.json();
  if (!r.ok) { alert(data.error); return; }
  voted[id] = option; localStorage.voted = JSON.stringify(voted);
  toast('✅ Vote recorded — thanks!');
  load();
}

function timeLeft(endsAt) {
  const ms = new Date(endsAt) - Date.now();
  if (ms <= 0) return 'closed';
  const h = Math.floor(ms / 3600e3), d = Math.floor(h / 24);
  return d ? `${d}d ${h % 24}h left` : `${h}h ${Math.floor(ms % 3600e3 / 60e3)}m left`;
}

async function load() {
  const q = new URLSearchParams();
  if ($('#filterGroup').value) q.set('group', $('#filterGroup').value);
  const st = $('#filterStatus').value;
  if (st === 'mine') q.set('mine', '1'); else if (st) q.set('status', st);
  let polls = await (await fetch('/api/polls?' + q)).json();
  const sharedId = new URLSearchParams(location.search).get('poll');
  if (sharedId) polls = polls.filter(p => p.id === sharedId);
  $('#polls').innerHTML = polls.length ? '' : '<p>No polls yet — create the first one above.</p>';
  for (const p of polls) {
    const div = document.createElement('div');
    div.className = 'poll';
    const showResults = !p.open || voted[p.id] !== undefined;
    div.innerHTML = `
      <h3></h3>
      <div class="meta"><span class="badge ${p.open ? '' : 'closed'}">${p.open ? timeLeft(p.endsAt) : 'Closed'}</span>
      🎯 <b class="grp"></b> · by ${p.ownerName || 'unknown'} · ${p.totalVotes} votes · ends ${new Date(p.endsAt).toLocaleString()}</div>
      <p class="desc"></p>
      <div class="sharerow"><input readonly value="${location.origin}/?poll=${p.id}">
      <button type="button" class="ghost copyLink">Copy share link</button></div>
      <div class="identity"></div><div class="opts"></div>
      <a href="/api/polls/${p.id}/export.csv">Export CSV</a>`;
    div.querySelector('h3').textContent = p.title;
    div.querySelector('.grp').textContent = p.targetGroup;
    div.querySelector('.desc').textContent = p.description;
    div.querySelector('.copyLink').onclick = async (e) => {
      await navigator.clipboard.writeText(location.origin + '/?poll=' + p.id);
      toast('🔗 Share link copied');
    };
    const identity = div.querySelector('.identity');
    let emailEl = null;
    if (p.isOwner) {
      identity.innerHTML = '<p class="ownnote">👑 Your poll — share the link above. Creators cannot vote on their own poll.</p>';
    } else if (p.voterMode === 'google' && !window.me) {
      identity.innerHTML = '<p class="ownnote">🔐 Google sign-in is required to vote on this poll. <button type="button" class="ghost" onclick="location.href=\'/\'">Sign in</button></p>';
    } else if (!window.me) {
      identity.innerHTML = '<label class="emaillabel">Your email (optional — or vote anonymously) <input type="email" placeholder="you@example.com"></label>';
      emailEl = identity.querySelector('input');
    }
    const opts = div.querySelector('.opts');
    p.options.forEach((o, i) => {
      const pct = p.totalVotes ? Math.round(p.counts[i] / p.totalVotes * 100) : 0;
      const btn = document.createElement('button');
      btn.className = 'optbtn';
      btn.innerHTML = showResults
        ? `<div class="bar" style="width:${pct}%"></div><span><span></span><span>${pct}% (${p.counts[i]})</span></span>`
        : `<span><span></span><span>Vote</span></span>`;
      btn.querySelector('span span').textContent = o + (voted[p.id] === i ? ' ✓' : '');
      btn.disabled = showResults || p.isOwner || (p.voterMode === 'google' && !window.me);
      btn.onclick = () => vote(p.id, i, emailEl);
      opts.appendChild(btn);
    });
    $('#polls').appendChild(div);
  }
}
$('#filterGroup').oninput = load;
$('#filterStatus').onchange = load;

// --- Google sign-in gate ---
async function initAuth() {
  const me = await (await fetch('/api/me')).json();
  window.me = me;
  if (me) return showApp(me.name, false);
  if (new URLSearchParams(location.search).get('poll')) {
    // Shared poll link: show the poll directly; voting identity is handled per-poll.
    document.querySelector('#landing').hidden = true;
    document.querySelector('#app').hidden = false;
    document.querySelector('#whoami').innerHTML = '<a href="/" style="color:#c7d2fe">Sign in</a>';
    document.querySelector('#logout').hidden = true;
    document.querySelector('#create').closest('.card').hidden = true;
    document.querySelector('.filters').hidden = true;
    load();
    return;
  }
  const { googleClientId } = await (await fetch('/api/config')).json();
  if (!googleClientId) {
    document.querySelector('#authErr').textContent =
      'Google sign-in is not configured yet: set GOOGLE_CLIENT_ID on the server (see README).';
    return;
  }
  const render = () => {
    google.accounts.id.initialize({ client_id: googleClientId, callback: onGoogle });
    google.accounts.id.renderButton(document.querySelector('#googleBtn'),
      { theme: 'outline', size: 'large', text: 'continue_with', width: 300 });
  };
  if (window.google?.accounts) render();
  else window.addEventListener('load', render);
}
async function onGoogle(resp) {
  document.querySelector('#signinStatus').textContent = 'Signing you in…';
  const r = await fetch('/api/auth/google', { method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ credential: resp.credential }) });
  const data = await r.json();
  if (!r.ok) { document.querySelector('#signinStatus').textContent=''; document.querySelector('#authErr').textContent = data.error; return; }
  document.querySelector('#signinStatus').textContent = 'Welcome, ' + data.name + ' 👋';
  window.me = data; showApp(data.name);
}
function toast(msg) {
  const el = document.querySelector('#toast');
  el.textContent = msg; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 3200);
}
function showApp(name, animate = true) {
  const landing = document.querySelector('#landing');
  const app = document.querySelector('#app');
  document.querySelector('#whoami').textContent = 'Hi, ' + name;
  const reveal = () => {
    landing.hidden = true;
    app.hidden = false;
    app.classList.remove('entering'); void app.offsetWidth;
    app.classList.add('entering');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    load();
  };
  if (animate && !landing.hidden) {
    landing.classList.add('leaving');
    setTimeout(reveal, 380);
  } else reveal();
}
document.querySelector('#logout').onclick = async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  location.reload();
};
initAuth();

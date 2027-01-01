const $ = (s, el = document) => el.querySelector(s);
// Works standalone (/) and mounted by the gateway (/trading-analyst/).
const BASE = location.pathname === '/trading-analyst' ||
  location.pathname.startsWith('/trading-analyst/') ? '/trading-analyst' : '';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let me = null;
let activeGroupId = null;
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}
const fmtPrice = (p) => p == null ? '—'
  : '₹' + Number(p).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function fmtChange(p) {
  if (!p || p.changePct == null) return '<span class="flat">—</span>';
  const cls = p.changePct > 0 ? 'up' : p.changePct < 0 ? 'down' : 'flat';
  const arrow = p.changePct > 0 ? '▲' : p.changePct < 0 ? '▼' : '';
  return `<span class="${cls}">${arrow} ${Math.abs(p.changePct).toFixed(2)}%</span>`;
}
const fmtAt = (iso) => iso ? new Date(iso).toLocaleTimeString('en-IN',
  { hour: 'numeric', minute: '2-digit' }) : '';

async function initAuth() {
  me = await (await fetch(BASE + '/api/me')).json().catch(() => null);
  if (me) return showApp();
  const { googleClientId } = await (await fetch(BASE + '/api/config')).json();
  if (!googleClientId) {
    $('#signinNote').textContent = 'Google sign-in is not configured yet (GOOGLE_CLIENT_ID).';
    return;
  }
  const render = () => {
    google.accounts.id.initialize({ client_id: googleClientId, callback: async (resp) => {
      const r = await fetch(BASE + '/api/auth/google', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: resp.credential }) });
      const data = await r.json();
      if (!r.ok) return toast(data.error || 'Sign-in failed');
      me = data; showApp();
    }});
    google.accounts.id.renderButton($('#googleBtn'),
      { theme: 'outline', size: 'large', text: 'continue_with', width: 300 });
  };
  if (window.google?.accounts) render();
  else window.addEventListener('load', render);
}
function showApp() {
  $('#landing').hidden = true;
  $('#app').hidden = false;
  $('#whoami').textContent = 'Hi, ' + me.name;
  loadGroups();
  loadMasterNote();
}
$('#logout').onclick = async () => {
  await fetch(BASE + '/api/auth/logout', { method: 'POST' });
  location.href = BASE + '/?fresh=' + Date.now();
};
$('#refreshPrices').onclick = async () => {
  toast('Refreshing prices…');
  const r = await fetch(BASE + '/api/prices/refresh', { method: 'POST' });
  const d = await r.json();
  toast(r.ok ? `Prices updated (${d.updated ?? 0}/${d.count ?? 0})` : 'Refresh failed');
  loadGroups();
};
async function loadMasterNote() {
  const d = await (await fetch(BASE + '/api/stocks?q=')).json().catch(() => null);
  if (!d) return;
  $('#masterNote').innerHTML =
    `NSE stock list: ${d.masterCount.toLocaleString('en-IN')} symbols` +
    (d.masterUpdatedAt ? ` · updated ${new Date(d.masterUpdatedAt).toLocaleDateString('en-IN')}` : ' · seed list') +
    ' · <a href="#" id="refreshMaster">refresh list</a>';
  $('#refreshMaster').onclick = async (e) => {
    e.preventDefault(); toast('Refreshing NSE stock list…');
    const r = await fetch(BASE + '/api/stocks/refresh-master', { method: 'POST' });
    const res = await r.json();
    toast(res.ok ? `Stock list updated: ${res.count} symbols` : 'Could not refresh — keeping current list');
    loadMasterNote();
  };
}


async function loadGroups() {
  const d = await (await fetch(BASE + '/api/groups')).json();
  const groups = d.groups || [];
  if (!groups.some(g => g.id === activeGroupId)) activeGroupId = groups[0]?.id || null;
  const tabs = $('#tabs');
  tabs.innerHTML = '';
  for (const g of groups) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tab' + (g.id === activeGroupId ? ' active' : '');
    b.textContent = g.name; b.setAttribute('role', 'tab');
    b.onclick = () => { activeGroupId = g.id; loadGroups(); };
    tabs.appendChild(b);
  }
  const add = document.createElement('button');
  add.type = 'button'; add.className = 'tab newtab'; add.textContent = '+ New tab';
  add.onclick = async () => {
    const name = prompt('New tab name', 'Group ' + (groups.length + 1));
    if (!name?.trim()) return;
    const r = await fetch(BASE + '/api/groups', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    const res = await r.json();
    if (!r.ok) return toast(res.error || 'Could not create');
    activeGroupId = res.group.id; toast('Tab created'); loadGroups();
  };
  tabs.appendChild(add);
  const box = $('#groups');
  box.innerHTML = '';
  const active = groups.find(g => g.id === activeGroupId);
  if (active) box.appendChild(groupEl(active));
  else box.innerHTML = '<p class="empty">No groups yet — tap + New tab.</p>';
}
function groupEl(g) {
  const div = document.createElement('section');
  div.className = 'group';
  const rows = g.stocks.map(s => `
    <tr>
      <td><span class="sym">${esc(s.symbol)}</span><br><span class="sname">${esc(s.name)}</span></td>
      <td class="price">${s.price ? fmtPrice(s.price.price) : '—'}</td>
      <td>${fmtChange(s.price)}</td>
      <td class="updated">${s.price ? fmtAt(s.price.at) + (s.price.stale ? ' · stale' : '') : 'pending'}</td>
      <td><button type="button" class="remove" title="Remove" data-remove="${esc(s.symbol)}">✕</button></td>
    </tr>`).join('');
  div.innerHTML = `
    <div class="grouphead">
      <h3>${esc(g.name)}</h3>
      <div class="groupactions">
        <button type="button" class="iconbtn" data-rename title="Rename" aria-label="Rename">✏️</button>
        <button type="button" class="iconbtn" data-delete title="Delete group" aria-label="Delete group">🗑️</button>
      </div>
    </div>
    ${g.stocks.length ? `<table>
      <thead><tr><th>Stock</th><th>Price</th><th>Change</th><th>Updated</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table>`
      : '<p class="empty">No stocks yet — search below to add.</p>'}
    <div class="addstock">
      <input type="search" placeholder="Search NSE symbol or company, e.g. RELIANCE, Infosys…" autocomplete="off">
      <div class="results" hidden></div>
    </div>`;

  div.querySelector('[data-rename]').onclick = async () => {
    const name = prompt('Rename group', g.name);
    if (!name?.trim()) return;
    await fetch(`${BASE}/api/groups/${g.id}`, { method: 'PUT',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    loadGroups();
  };
  div.querySelector('[data-delete]').onclick = async () => {
    if (!confirm(`Delete group "${g.name}"?`)) return;
    await fetch(`${BASE}/api/groups/${g.id}`, { method: 'DELETE' });
    toast('Group deleted'); loadGroups();
  };
  div.querySelectorAll('[data-remove]').forEach(btn => {
    btn.onclick = async () => {
      await fetch(`${BASE}/api/groups/${g.id}/stocks/${encodeURIComponent(btn.dataset.remove)}`,
        { method: 'DELETE' });
      loadGroups();
    };
  });

  const input = div.querySelector('.addstock input');
  const results = div.querySelector('.results');
  let debounce;
  input.oninput = () => {
    clearTimeout(debounce);
    const q = input.value.trim();
    if (q.length < 1) { results.hidden = true; return; }
    debounce = setTimeout(async () => {
      const d = await (await fetch(BASE + '/api/stocks?q=' + encodeURIComponent(q))).json();
      if (!d.stocks?.length) {
        results.innerHTML = '<button type="button" disabled>No matches</button>';
      } else {
        results.innerHTML = d.stocks.map(s =>
          `<button type="button" data-symbol="${esc(s.symbol)}">
             <span class="sym">${esc(s.symbol)}</span>
             <span class="sname">${esc(s.name)}</span></button>`).join('');
        results.querySelectorAll('[data-symbol]').forEach(btn => {
          btn.onclick = async () => {
            const r = await fetch(`${BASE}/api/groups/${g.id}/stocks`, { method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ symbol: btn.dataset.symbol }) });
            const res = await r.json();
            if (!r.ok) return toast(res.error || 'Could not add');
            toast(btn.dataset.symbol + ' added');
            setTimeout(loadGroups, 1200); // allow price fetch to land
            loadGroups();
          };
        });
      }
      results.hidden = false;
    }, 250);
  };
  input.onblur = () => setTimeout(() => { results.hidden = true; }, 200);
  return div;
}
initAuth();

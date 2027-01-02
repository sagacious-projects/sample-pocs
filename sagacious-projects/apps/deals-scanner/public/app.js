// Deals Scanner frontend — prefix-aware (works standalone and under the
// gateway at /deals-scanner/). Browsing is public; Google sign-in unlocks
// per-user expected prices, ⭐ tracking and 👎 uninterested items.
const BASE = location.pathname.replace(/\/(index\.html)?$/, '');
const api = p => fetch(BASE + p).then(r => r.json());
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = n => n == null ? '—' : '₹' + Number(n).toLocaleString('en-IN',
  { maximumFractionDigits: 2 });
const VERDICT = {
  steal: ['🔥 Steal', 'steal'], good: ['✅ Good', 'good'],
  ok: ['➖ OK', 'ok'], inflated: ['⚠️ Inflated MRP', 'inflated'],
};
let portal = 'firstclub';
let me = null;
const byFsn = new Map(); // fsn -> deal (for track/edit actions)

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2600);
}

// ---- Auth ----
let googleClientId = '';
let gsiInitialized = false;
let gsiRendered = false;
let gsiLoadPromise = null;

async function handleGoogleCredential(resp) {
  const r = await fetch(BASE + '/api/auth/google', { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential: resp.credential }) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return toast(data.error || 'Sign-in failed');
  me = data; renderAuth(); loadDeals();
  toast(`Signed in as ${me.email}${me.role === 'admin' ? ' (admin)' : ''}`);
}
function loadGsiScript() {
  if (window.google?.accounts?.id) return Promise.resolve(true);
  if (gsiLoadPromise) return gsiLoadPromise;
  gsiLoadPromise = new Promise(resolve => {
    // Retry with a fresh script element: the static tag in index.html may
    // have been blocked or failed (seen on iPhone, where renderButton then
    // leaves an empty span and no visible sign-in at all).
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client?retry=' + Date.now();
    script.async = true;
    const done = ok => { clearTimeout(timer); gsiLoadPromise = null; resolve(ok); };
    const timer = setTimeout(() => done(!!window.google?.accounts?.id), 8000);
    script.onload = () => done(!!window.google?.accounts?.id);
    script.onerror = () => done(false);
    document.head.appendChild(script);
  });
  return gsiLoadPromise;
}
function initializeGsi() {
  if (!window.google?.accounts?.id || !googleClientId) return false;
  if (!gsiInitialized) {
    google.accounts.id.initialize(
      { client_id: googleClientId, callback: handleGoogleCredential });
    gsiInitialized = true;
  }
  return true;
}
function renderGoogleButton() {
  if (me || gsiRendered || !initializeGsi()) return gsiRendered;
  try {
    google.accounts.id.renderButton($('#googleBtn'),
      { theme: 'outline', size: 'medium', text: 'signin_with' });
  } catch { return false; }
  // renderButton injects an iframe; only hide the fallback once it exists,
  // so a blocked/failed GSI never leaves the page with no sign-in button.
  let tries = 0;
  const check = () => {
    if ($('#googleBtn').querySelector('iframe, div')) {
      gsiRendered = true; renderAuth();
    } else if (++tries < 20) setTimeout(check, 150);
  };
  check();
  return true;
}
async function initAuth() {
  me = await api('/api/me').catch(() => null);
  renderAuth();
  if (me) return;
  ({ googleClientId = '' } = await api('/api/config').catch(() => ({})));
  if (!googleClientId) return; // fallback stays visible; click explains
  if (renderGoogleButton()) return;
  // Static GSI script may still be loading; poll briefly, fallback covers us.
  let tries = 0;
  const wait = () => {
    if (me || renderGoogleButton()) return;
    if (++tries < 25) setTimeout(wait, 200);
  };
  wait();
}
function renderAuth() {
  $('#whoami').innerHTML = me
    ? `${esc(me.name)} <span class="role ${esc(me.role)}">${esc(me.role)}</span>` : '';
  $('#googleBtn').hidden = !!me;
  $('#googleFallback').hidden = !!me || gsiRendered;
  $('#logout').hidden = !me;
}
$('#googleFallback').onclick = async () => {
  const btn = $('#googleFallback');
  if (!googleClientId) {
    ({ googleClientId = '' } = await api('/api/config').catch(() => ({})));
    if (!googleClientId)
      return toast('Google sign-in is not configured on the server yet');
  }
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = 'Loading Google sign-in…';
  try {
    if (!window.google?.accounts?.id) await loadGsiScript();
    if (!initializeGsi()) throw new Error('gsi-unavailable');
    renderGoogleButton();
    google.accounts.id.prompt(notification => {
      if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
        // One Tap can be suppressed (e.g. previously dismissed); the
        // rendered Google button, if present, is the way in.
        setTimeout(() => { if (!gsiRendered && !me)
          toast('Google sign-in could not open. Try again, or check content blockers.'); }, 700);
      }
    });
  } catch {
    toast('Google sign-in could not load. Check your connection or content blocker, then try again.');
  } finally {
    btn.disabled = false;
    btn.textContent = label;
    renderAuth();
  }
};
$('#logout').onclick = async () => {
  await fetch(BASE + '/api/auth/logout', { method: 'POST' });
  location.href = BASE + '/?fresh=' + Date.now();
};
function needLogin() {
  toast('Sign in with Google to track items, hide uninterested ones and set expected prices');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---- Deals ----
function expectedLine(p) {
  if (p.userExpectedPrice == null) return '';
  const who = p.expectedSource === 'admin' ? 'Admin expected (default)' : 'Your expected';
  if (p.notWorth)
    return `<div class="expected bad">🚫 Not worth it — ${who.toLowerCase()} ${inr(1)}</div>`;
  const d = p.diffFromExpected, pct = Math.abs(p.diffFromExpectedPct);
  const cls = p.atOrBelowExpected ? 'good' : 'bad';
  const rel = d === 0 ? 'exactly at your expected price'
    : d < 0 ? `${inr(-d)} (${pct}%) below expected`
    : `${inr(d)} (${pct}%) above expected`;
  return `<div class="expected ${cls}">${who}: <strong>${inr(p.userExpectedPrice)}</strong> · ${rel}</div>`;
}
function row(p) {
  byFsn.set(p.fsn, p);
  const [label, cls] = VERDICT[p.verdict] || VERDICT.ok;
  return `<div class="deal${p.uninterested ? ' uninterested' : ''}">
    <div class="dealmain">
      <div class="dname">${esc(p.brand)} ${esc(p.name)} <span class="qty">${esc(p.qty)}</span></div>
      <div class="dcat">${esc(p.cat)} · history: ${p.historyPoints} pts` +
      (p.expectedPrice != null ? ` · usually ${inr(p.expectedPrice)}` : '') +
      (p.historyMin != null ? ` · lowest ${inr(p.historyMin)}` : '') + `</div>
      ${expectedLine(p)}
    </div>
    <div class="dprice"><strong>${inr(p.price)}</strong>
      <span class="mrp">${inr(p.mrp)}</span>
      <span class="off">${p.off}% off</span></div>
    <div class="dverdict"><span class="badge ${cls}">${label}</span>` +
      (p.thresholdPrice != null
        ? `<div class="thresh">buy ≤ ${inr(p.thresholdPrice)}</div>` : '') +
    `<div class="dactions">
       <button type="button" class="iconbtn trackBtn${p.tracked ? ' is-tracked' : ''}"
         data-fsn="${esc(p.fsn)}" aria-pressed="${!!p.tracked}"
         title="${p.tracked ? 'Stop tracking' : 'Track this item'}">★</button>
       <button type="button" class="iconbtn uninterestBtn${p.uninterested ? ' is-uninterested' : ''}"
         data-fsn="${esc(p.fsn)}" aria-pressed="${!!p.uninterested}"
         title="${p.uninterested ? 'Remove from uninterested' : 'Not interested — hide this item'}">👎</button>
       <button type="button" class="iconbtn editBtn" data-fsn="${esc(p.fsn)}"
         title="Set your expected price">✏️</button>
     </div></div></div>`;
}

async function loadDeals() {
  const params = new URLSearchParams({
    portal, category: $('#category').value, minOff: $('#band').value,
    verdict: $('#verdict').value, q: $('#q').value.trim(), limit: 300,
    tracked: $('#trackedOnly').checked ? '1' : '',
    showUninterested: $('#showUninterested').checked ? '1' : '',
  });
  const [d, tracked] = await Promise.all([
    api('/api/deals?' + params),
    me ? api(`/api/deals?portal=${portal}&tracked=1&limit=300` +
      ($('#showUninterested').checked ? '&showUninterested=1' : '')) : Promise.resolve(null),
  ]);
  const cat = $('#category'), keep = cat.value;
  cat.innerHTML = '<option value="">All categories</option>' +
    d.categories.map(c => `<option${c === keep ? ' selected' : ''}>${esc(c)}</option>`).join('');
  $('#meta').textContent = `${d.count} deals · last scan ` +
    (d.lastScanAt ? new Date(d.lastScanAt).toLocaleString('en-IN') : 'never') +
    (d.lastScanSource ? ` (${d.lastScanSource})` : '');
  $('#tracked').innerHTML = tracked?.deals.length
    ? `<h2>⭐ Tracked (${tracked.count})</h2>` + tracked.deals.map(row).join('')
    : me ? '<h2>⭐ Tracked</h2><p class="empty">Nothing tracked yet — tap ★ on any item.</p>' : '';
  const steals = d.deals.filter(p => p.verdict === 'steal');
  $('#steals').innerHTML = steals.length
    ? `<h2>🔥 Steal deals (${steals.length})</h2>` + steals.map(row).join('') : '';
  $('#deals').innerHTML = d.deals.length
    ? `<h2>Deals (${d.count}${d.returned < d.count ? `, showing ${d.returned}` : ''})</h2>` +
      d.deals.map(row).join('')
    : '<p class="empty">No deals match. Try a wider filter, or run a scan.</p>';
}

async function putPref(fsn, patch) {
  const r = await fetch(BASE + '/api/prefs', { method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fsn, ...patch }) });
  const data = await r.json();
  if (!r.ok) { toast(data.error || 'Could not save'); return false; }
  return true;
}
document.addEventListener('click', async (e) => {
  const track = e.target.closest('.trackBtn');
  const uninterest = e.target.closest('.uninterestBtn');
  const edit = e.target.closest('.editBtn');
  if (!track && !uninterest && !edit) return;
  if (!me) return needLogin();
  const fsn = (track || uninterest || edit).dataset.fsn;
  const p = byFsn.get(fsn);
  if (track) {
    if (await putPref(fsn, { tracked: !p?.tracked })) {
      toast(p?.tracked ? 'Removed from tracked' : '⭐ Tracking');
      loadDeals();
    }
    return;
  }
  if (uninterest) {
    if (await putPref(fsn, { uninterested: !p?.uninterested })) {
      toast(p?.uninterested ? 'Removed from uninterested'
        : '👎 Hidden — tick “Show uninterested” to undo');
      loadDeals();
    }
    return;
  }
  const current = p?.expectedSource === 'own' ? p.userExpectedPrice : '';
  const input = prompt(
    `Your expected price for ${p?.brand || ''} ${p?.name || ''} (now ${inr(p?.price)}).\n` +
    'Minimum ₹1. Enter 0 if it is not worth buying at all. ' +
    'Leave blank to clear.' +
    (me.role === 'admin' ? '\nAs admin, this also becomes the default shown to others.' : ''),
    current);
  if (input === null) return;
  const value = input.trim() === '' ? null : Number(input);
  if (value !== null && (!Number.isFinite(value) || value < 0))
    return toast('Enter a price of 0 or more');
  if (await putPref(fsn, { expectedPrice: value })) {
    toast(value === null ? 'Expected price cleared'
      : value === 0 ? '🚫 Marked not worth it (₹1)'
      : `Expected price set: ${inr(Math.max(1, value))}`);
    loadDeals();
  }
});

async function loadPortals() {
  const d = await api('/api/portals');
  $('#portals').innerHTML = d.portals.map(p =>
    `<button type="button" class="portal${p.id === portal ? ' active' : ''}"
      ${p.enabled ? '' : 'disabled'} data-portal="${p.id}">${esc(p.name)}` +
      (p.enabled ? '' : ' <small>coming soon</small>') + '</button>').join('');
  document.querySelectorAll('.portal:not([disabled])').forEach(b =>
    b.onclick = () => { portal = b.dataset.portal; loadPortals(); loadDeals(); });
}

async function loadLogs() {
  const d = await api('/api/logs?limit=60');
  $('#logBox').textContent = d.logs.length
    ? d.logs.map(l => `${l.t} [${l.level}] ${l.msg}`).join('\n')
    : 'No logs yet.';
}

let timer;
['#q', '#category', '#band', '#verdict', '#trackedOnly', '#showUninterested'].forEach(s =>
  $(s).addEventListener('input', () => {
    clearTimeout(timer); timer = setTimeout(loadDeals, 250);
  }));
$('#logsBtn').onclick = loadLogs;

initAuth().then(() => { loadPortals(); loadDeals(); loadLogs(); });

// Deals Scanner frontend — prefix-aware (works standalone and under the
// gateway at /deals-scanner/). Browsing is public; Google sign-in unlocks
// per-user expected prices, ⭐ tracking and 👎 uninterested items.
// Dark mode: persisted, applied before first render where possible.
try { if (localStorage.getItem('deals-theme') === 'dark')
  document.documentElement.dataset.theme = 'dark'; } catch {}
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
// Product names often repeat the brand ("Grocery Farm" + "Grocery Farm
// Gond Katira", "The Whole Truth" + "Whole Truth Plant Protein"): strip
// brand prefixes from the name so the brand shows once.
function displayName(p) {
  const brand = String(p?.brand || '').trim();
  const name = String(p?.name || '').trim();
  if (!brand) return name;
  if (!name) return brand;
  const variants = [...new Set([brand, brand.replace(/^the\s+/i, '')])]
    .filter(Boolean).sort((a, b) => b.length - a.length);
  let rest = name;
  for (;;) {
    const v = variants.find(v => rest.toLowerCase().startsWith(v.toLowerCase()) &&
      (!rest[v.length] || /[\s\-\u2013\u2014:|,]/.test(rest[v.length])));
    if (!v) break;
    rest = rest.slice(v.length).replace(/^[\s\-\u2013\u2014:|,]+/, '');
    if (!rest) break;
  }
  return rest ? `${brand} ${rest}` : brand;
}
let waitingOpen = false; // Waiting starts collapsed; remember toggle
let stealsOpen = true; // Steals collapsible too, but expanded by default
const atPriceSeen = new Set(); // celebrate only newly-seen at-price items
let portal = 'firstclub';
let me = null;
const PAGE_SIZE = 100;
let page = 1;
let verdict = ''; // verdict chip filter ('' = all)
const byFsn = new Map(); // fsn -> deal (for track/edit actions)

const CAT_ICONS = [[/fruit|vegetable|fresh/i,'🥦'],[/dairy|milk|curd|paneer|egg/i,'🥛'],
 [/rice|atta|flour|staple|dal|pulse|grain/i,'🌾'],[/snack|namkeen|chip|biscuit|cookie/i,'🍪'],
 [/dry fruit|nut|seed/i,'🥜'],[/spice|masala/i,'🌶️'],[/beverage|juice|tea|coffee|drink/i,'🧃'],
 [/sweet|chocolate|dessert/i,'🍫'],[/protein|health|supplement/i,'💪'],
 [/clean|detergent|household|tissue/i,'🧴'],[/personal|soap|shampoo|beauty/i,'🧼'],
 [/oil|ghee/i,'🫒'],[/bread|bakery|batter/i,'🍞'],[/meat|chicken|fish|seafood/i,'🍗'],
 [/baby|kid/i,'🧸'],[/frozen|ice cream/i,'🧊']];
const catIcon = c => (CAT_ICONS.find(([re]) => re.test(c || '')) || [,'🏷️'])[1];
function sparkline(p) {
  const pts = (p.spark || []).filter(n => n > 0);
  if (pts.length < 2) return '';
  const min = Math.min(...pts), max = Math.max(...pts), span = max - min || 1;
  const xy = pts.map((v, i) =>
    `${(i / (pts.length - 1) * 72).toFixed(1)},${(20 - (v - min) / span * 18).toFixed(1)}`).join(' ');
  const down = pts[pts.length - 1] <= pts[0];
  return `<svg class="spark" viewBox="0 0 72 22" width="72" height="22" role="img"
    aria-label="Price history ${inr(min)} to ${inr(max)}">
    <polyline points="${xy}" fill="none" stroke="${down ? '#15803d' : '#b91c1c'}"
      stroke-width="2" stroke-linejoin="round"/></svg>`;
}
let toastTimer;
function toast(msg, ms = 3600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); // a second toast gets its full time
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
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
  me = data; closeSigninModal(false); renderAuth(); loadDeals();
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
const isAdmin = () => me?.role === 'admin';
function showTab(name) {
  const logs = name === 'logs' && isAdmin(); // Logs tab is admin-only
  $('#dealsTab').hidden = logs;
  $('#logsTab').hidden = !logs;
  $('#tabDealsBtn').classList.toggle('active', !logs);
  $('#tabLogsBtn').classList.toggle('active', logs);
  $('#tabDealsBtn').setAttribute('aria-selected', String(!logs));
  $('#tabLogsBtn').setAttribute('aria-selected', String(logs));
  if (logs) loadLogs();
}
function renderAuth() {
  $('#whoami').innerHTML = me
    ? `${esc(me.name)} <span class="role ${esc(me.role)}">${esc(me.role)}</span>` : '';
  $('#googleBtn').hidden = !!me;
  $('#googleFallback').hidden = !!me || gsiRendered;
  $('#logout').hidden = !me;
  $('#bellBtn').hidden = !me;
  if (me) loadAlerts();
  // Whole tabs row is admin-only (Deals | Logs + future management
  // tabs): signed-out and non-admin users don't see it at all, and
  // the deals panel is always their default/only view.
  $('#adminTabs').hidden = !isAdmin();
  $('#tabLogsBtn').hidden = !isAdmin();
  if (!isAdmin()) showTab('deals');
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
// Signed-out ★/👎/✏️ (v2.2): open a sign-in modal where the user
// already is. The old flow toasted at the bottom and smooth-scrolled
// to the header, so on mobile the text flashed by and was gone before
// the sign-in button arrived. Now: no scroll at all (scroll position
// is preserved), a fresh Google button is rendered inside the modal
// and highlighted (moving the header button's iframe would reload
// it; the plain fallback button is moved instead when GSI hasn't
// rendered), and focus returns to the tapped button
// (preventScroll, so focusing can't jump the page either).
let signinReturnFocus = null;
function restoreSigninButtons() {
  const fallback = $('#googleFallback');
  fallback.classList.remove('signin-highlight');
  if (fallback.parentElement === $('#signinSlot'))
    document.querySelector('.headright')
      .insertBefore(fallback, $('#logout')); // back to its header spot
  $('#signinSlot').innerHTML = ''; // drop the modal's Google button
}
function closeSigninModal(restoreFocus = true) {
  if ($('#signinBackdrop').hidden) return;
  $('#signinBackdrop').hidden = true;
  restoreSigninButtons();
  if (restoreFocus) signinReturnFocus?.focus?.({ preventScroll: true });
  signinReturnFocus = null;
}
function needLogin(action = 'do that', returnFocus) {
  signinReturnFocus = returnFocus || document.activeElement;
  $('#signinText').textContent =
    `Sign in with Google to ${action}. You'll stay right here — ` +
    'nothing moves and no deals are lost.';
  const slot = $('#signinSlot');
  slot.innerHTML = '';
  if (initializeGsi()) {
    const btn = document.createElement('div');
    btn.className = 'signin-highlight';
    slot.appendChild(btn);
    try {
      google.accounts.id.renderButton(btn,
        { theme: 'outline', size: 'large', text: 'signin_with' });
    } catch { btn.remove(); }
  }
  if (!gsiRendered) { // GSI blocked/not loaded: fallback button instead
    $('#googleFallback').classList.add('signin-highlight');
    slot.appendChild($('#googleFallback')); // plain button: safe to move
  }
  renderAuth(); // correct hidden state for whichever button applies
  // If the modal's Google button never materialises (blocked GSI),
  // swap in the fallback so the modal is never a dead end.
  setTimeout(() => {
    if (me || $('#signinBackdrop').hidden ||
        slot.querySelector('iframe, #googleFallback')) return;
    const fallback = $('#googleFallback');
    fallback.classList.add('signin-highlight');
    slot.appendChild(fallback);
    fallback.hidden = false;
  }, 900);
  $('#signinBackdrop').hidden = false;
  const target = !$('#googleFallback').hidden
    ? $('#googleFallback') : $('#signinCancel');
  target.focus({ preventScroll: true });
}
$('#signinCancel').onclick = () => closeSigninModal();
$('#signinBackdrop').addEventListener('click', e => {
  if (e.target === e.currentTarget) closeSigninModal(); // backdrop only
});
document.addEventListener('keydown', e => {
  if ($('#signinBackdrop').hidden) return;
  if (e.key === 'Escape') return closeSigninModal();
  if (e.key !== 'Tab') return;
  // Keep Tab focus inside the dialog.
  const els = [...document.querySelectorAll(
    '#signinBackdrop button:not([hidden])')];
  if (!els.length) return;
  const first = els[0], last = els[els.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault(); last.focus({ preventScroll: true });
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault(); first.focus({ preventScroll: true });
  }
});

// ---- Deals ----
function expectedLine(p) {
  // Own expected price and the admin suggestion are separate things:
  // only your own moves an item into Waiting; the admin's is just a
  // label on an item that stays in Deals.
  if (p.userExpectedPrice != null) {
    if (p.notWorth)
      return `<div class="expected bad">🚫 Not worth it — your expected ${inr(1)}</div>`;
    const d = p.diffFromExpected, pct = Math.abs(p.diffFromExpectedPct);
    const cls = p.atOrBelowExpected ? 'good' : 'bad';
    const rel = d === 0 ? 'exactly at your expected price'
      : d < 0 ? `${inr(-d)} (${pct}%) below your expected`
      : `${inr(d)} (${pct}%) above your expected`;
    const bar = p.atOrBelowExpected ? '' :
      `<div class="waitbar"><div style="width:${Math.min(100, Math.round(p.userExpectedPrice / p.price * 100))}%"></div></div>`;
    return `<div class="expected ${cls}">Your expected: <strong>${inr(p.userExpectedPrice)}</strong> · ${rel}</div>${bar}`;
  }
  if (p.adminSuggestedPrice != null) {
    if (p.adminNotWorth)
      return `<div class="expected admin">Admin suggested: 🚫 not worth it</div>`;
    const d = Math.round((p.price - p.adminSuggestedPrice) * 100) / 100;
    const pct = Math.abs(Math.round(d / p.adminSuggestedPrice * 10000) / 100);
    const rel = d === 0 ? 'exactly at the suggested price'
      : d < 0 ? `${inr(-d)} (${pct}%) below suggested`
      : `${inr(d)} (${pct}%) above suggested`;
    return `<div class="expected admin">Admin suggested: <strong>${inr(p.adminSuggestedPrice)}</strong> · ${rel}</div>`;
  }
  return '';
}
function row(p) {
  byFsn.set(p.fsn, p);
  const [label, cls] = VERDICT[p.verdict] || VERDICT.ok;
  return `<div class="deal${p.uninterested ? ' uninterested' : ''}">
    <div class="dealmain">
      <div class="dname">${esc(displayName(p))} <span class="qty">${esc(p.qty)}</span></div>
      <div class="dcat">${catIcon(p.cat)} ${esc(p.cat)} · history: ${p.historyPoints} pts` +
      (p.expectedPrice != null ? ` · usually ${inr(p.expectedPrice)}` : '') +
      (p.historyMin != null ? ` · lowest ${inr(p.historyMin)}` : '') + `</div>
      ${expectedLine(p)}
    </div>
    <div class="dspark">${sparkline(p)}</div>
    <div class="dprice"><strong>${inr(p.price)}</strong>
      <span class="mrp">${inr(p.mrp)}</span>
      <span class="off">${p.off}% off</span></div>
    <div class="dverdict"><span class="badge ${cls}">${label}</span>` +
      (p.thresholdPrice != null
        ? `<div class="thresh">buy ≤ ${inr(Math.round(p.thresholdPrice))}</div>` : '') +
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

// Compact pager: Prev/Next + 1 … window around current … last.
function pagerHtml(d) {
  if (!d || d.pages <= 1) return '';
  const nums = [...new Set([1, d.page - 2, d.page - 1, d.page,
    d.page + 1, d.page + 2, d.pages])]
    .filter(n => n >= 1 && n <= d.pages).sort((a, b) => a - b);
  let last = 0, out = '';
  for (const n of nums) {
    if (n - last > 1) out += '<span class="pagegap">…</span>';
    out += `<button type="button" class="pagebtn${n === d.page ? ' active' : ''}"
      data-page="${n}" ${n === d.page ? 'aria-current="page"' : ''}>${n}</button>`;
    last = n;
  }
  return `<button type="button" class="pagebtn" data-page="${d.page - 1}"
      ${d.page <= 1 ? 'disabled' : ''}>‹ Prev</button>${out}
    <button type="button" class="pagebtn" data-page="${d.page + 1}"
      ${d.page >= d.pages ? 'disabled' : ''}>Next ›</button>
    <span class="pageinfo">Page ${d.page} of ${d.pages}</span>`;
}

// Page change: land at the top of the Deals list, just below the
// (visible) sticky bar — not page top, not under the bar. The bar is
// forced visible and auto-hide is suppressed during the smooth scroll
// so it doesn't slide away mid-journey and leave a gap.
let suppressBarHideUntil = 0;
function stickyOffset() {
  const inner = document.querySelector('.stickyinner');
  return (inner ? inner.offsetHeight : 0) + 12;
}
function scrollToDealsTop() {
  const bar = $('#stickyBar');
  if (bar) bar.classList.remove('bar-hidden');
  suppressBarHideUntil = Date.now() + 900;
  const el = $('#deals');
  const y = el.getBoundingClientRect().top + window.scrollY - stickyOffset();
  window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
}
let loadSeq = 0; // ignore stale responses (fast typing/scrolling)
let lastCategories = '';
async function loadDeals(scrollToDeals = false) {
  const seq = ++loadSeq;
  const filters = {
    portal, category: $('#category').value, minOff: $('#band').value,
    q: $('#q').value.trim(), sort: $('#sort').value,
    tracked: $('#trackedOnly').checked ? '1' : '',
    showUninterested: $('#showUninterested').checked ? '1' : '',
  };
  const params = new URLSearchParams({ ...filters,
    verdict, limit: PAGE_SIZE, page });
  // Steals get their own small query (top 20) so the section does not
  // depend on which deals page is showing; count is the true total.
  const stealParams = new URLSearchParams({ ...filters,
    verdict: 'steal', limit: 20, page: 1, excludeAtPrice: '1' });
  const [d, stealsRes, tracked, waiting, atPrice] = await Promise.all([
    api('/api/deals?' + params),
    verdict && verdict !== 'steal'
      ? Promise.resolve(null) : api('/api/deals?' + stealParams),
    me ? api(`/api/deals?portal=${portal}&tracked=1&includeWaiting=1&limit=${PAGE_SIZE}` +
      ($('#showUninterested').checked ? '&showUninterested=1' : '')) : Promise.resolve(null),
    // Waiting-for-price section: own query, closest to target first.
    me ? api(`/api/deals?portal=${portal}&waiting=1&limit=${PAGE_SIZE}` +
      ($('#showUninterested').checked ? '&showUninterested=1' : '')) : Promise.resolve(null),
    // At-your-price section: own expected met, biggest saving first.
    me ? api(`/api/deals?portal=${portal}&atPrice=1&limit=${PAGE_SIZE}` +
      ($('#showUninterested').checked ? '&showUninterested=1' : '')) : Promise.resolve(null),
  ]);
  if (seq !== loadSeq) return; // a newer load superseded this one
  // Preserve scroll position across the re-render: replacing section
  // HTML above the viewport otherwise lets scroll anchoring yank the
  // page (e.g. back to the focused search input at the top).
  const keepScrollY = window.scrollY;
  page = d.page; // server clamps out-of-range pages
  const cat = $('#category'), keep = cat.value;
  const catsKey = d.categories.join('\n');
  if (catsKey !== lastCategories) { // rebuild only when the list changes
    lastCategories = catsKey;
    cat.innerHTML = '<option value="">All categories</option>' +
      d.categories.map(c => `<option value="${esc(c)}"${c === keep ? ' selected' : ''}>${catIcon(c)} ${esc(c)}</option>`).join('');
  }
  $('#meta').textContent = `${d.count} deals · last scan ` +
    (d.lastScanAt ? new Date(d.lastScanAt).toLocaleString('en-IN') : 'never') +
    (d.lastScanSource ? ` (${d.lastScanSource})` : '');
  // At your price: most important, first, never collapsible. The
  // celebrate class (glow + icon bounce) only plays when an item is
  // newly seen, so filter typing doesn't replay it.
  const atPriceNew = atPrice?.deals.some(p => !atPriceSeen.has(p.fsn));
  atPrice?.deals.forEach(p => atPriceSeen.add(p.fsn));
  $('#atprice').innerHTML = atPrice?.deals.length
    ? `<div class="atpricebox${atPriceNew ? ' celebrate' : ''}">` +
      `<h2><span class="atpriceicon" aria-hidden="true">🎉</span> ` +
      `✅ At your price (${atPrice.count}` +
      (atPrice.returned < atPrice.count ? `, showing ${atPrice.returned}` : '') +
      ')</h2><p class="empty">At or below your expected price — ready to buy.</p>' +
      atPrice.deals.map(row).join('') + '</div>'
    : '';
  // Empty Tracked section is hidden entirely (saves scroll).
  $('#tracked').innerHTML = tracked?.deals.length
    ? `<h2>⭐ Tracked (${tracked.count})</h2>` + tracked.deals.map(row).join('')
    : '';
  $('#waiting').innerHTML = waiting?.deals.length
    ? `<details class="collapsebox waitingbox" id="waitingBox"${waitingOpen ? ' open' : ''}>` +
      `<summary><span class="collapsetitle">🎯 Waiting for your price (${waiting.count}` +
      (waiting.returned < waiting.count ? `, showing ${waiting.returned}` : '') +
      ')</span><span class="collapsestate" aria-hidden="true">' +
      '<span class="state-closed">Collapsed</span>' +
      '<span class="state-open">Expanded</span>' +
      '<span class="collapsechevron">▸</span></span></summary>' +
      '<p class="empty">Above your expected price — they move into ✅ At your price once the price drops to it.</p>' +
      waiting.deals.map(row).join('') + '</details>'
    : '';
  const steals = stealsRes?.deals || [];
  $('#steals').innerHTML = steals.length
    ? `<details class="collapsebox stealsbox" id="stealsBox"${stealsOpen ? ' open' : ''}>` +
      `<summary><span class="collapsetitle">🔥 Steal deals (${stealsRes.count}` +
      (stealsRes.returned < stealsRes.count ? `, showing ${stealsRes.returned}` : '') +
      ')</span><span class="collapsestate" aria-hidden="true">' +
      '<span class="state-closed">Collapsed</span>' +
      '<span class="state-open">Expanded</span>' +
      '<span class="collapsechevron">▸</span></span></summary>' +
      steals.map(row).join('') + '</details>' : '';
  const from = d.count ? (d.page - 1) * d.limit + 1 : 0;
  const to = (d.page - 1) * d.limit + d.returned;
  $('#deals').innerHTML = d.deals.length
    ? `<h2>Deals (${d.count}, showing ${from}–${to})</h2>` +
      d.deals.map(row).join('')
    : '<p class="empty">No deals match. Try a wider filter, or run a scan.</p>';
  $('#pagerTop').innerHTML = pagerHtml(d);
  $('#pagerBottom').innerHTML = pagerHtml(d);
  if (scrollToDeals) scrollToDealsTop();
  else if (window.scrollY !== keepScrollY)
    window.scrollTo(0, keepScrollY); // undo any anchoring jump
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('.pagebtn');
  if (!b || b.disabled) return;
  const next = Number(b.dataset.page);
  if (!next || next === page) return;
  page = next;
  loadDeals(true);
});

async function putPref(fsn, patch) {
  const r = await fetch(BASE + '/api/prefs', { method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fsn, ...patch }) });
  const data = await r.json();
  if (!r.ok) { toast(data.error || 'Could not save'); return false; }
  return true;
}

// ---- Expected-price modal (themed replacement for window.prompt) ----
let expectedTarget = null; // {fsn, price, returnFocus}
function expectedError(msg) {
  const el = $('#expectedError');
  el.textContent = msg || '';
  el.hidden = !msg;
  $('#expectedInput').setAttribute('aria-invalid', String(!!msg));
}
function syncExpectedChips() {
  const v = Number($('#expectedInput').value);
  document.querySelectorAll('#expectedChips .modalchip').forEach(c =>
    c.setAttribute('aria-pressed',
      String($('#expectedInput').value !== '' && Number(c.dataset.value) === v)));
  const hint = $('#expectedHint'), price = expectedTarget?.price;
  if ($('#expectedInput').value === '' || !Number.isFinite(v)) hint.textContent = '';
  else if (v === 0) hint.textContent = '🚫 Not worth buying at all';
  else if (price > 0) {
    const pct = Math.round(Math.abs(price - v) / price * 100);
    hint.textContent = v === price ? 'Same as the current price'
      : `${inr(Math.abs(price - v))} (${pct}%) ${v < price ? 'below' : 'above'} the current price`;
  } else hint.textContent = '';
}
function setExpectedInput(value) {
  $('#expectedInput').value = value;
  expectedError('');
  syncExpectedChips();
  $('#expectedInput').focus();
  $('#expectedInput').select();
}
function closeExpectedModal() {
  $('#expectedBackdrop').hidden = true;
  document.body.style.overflow = '';
  expectedTarget?.returnFocus?.focus?.();
  expectedTarget = null;
}
function openExpectedModal(p, returnFocus) {
  if (!p) return;
  const admin = isAdmin();
  // Prefill: your own expected price, else the admin suggestion as a
  // starting point (saving then sets your own). 0 = not worth it.
  const own = p.userExpectedPrice != null
    ? (p.notWorth ? 0 : p.userExpectedPrice) : null;
  const suggested = p.adminSuggestedPrice != null
    ? (p.adminNotWorth ? 0 : p.adminSuggestedPrice) : null;
  expectedTarget = { fsn: p.fsn, price: p.price, returnFocus };
  $('#expectedTag').textContent = admin
    ? '👑 Admin suggested price' : '🎯 Your expected price';
  $('#expectedTag').classList.toggle('admin', admin);
  $('#expectedTitle').textContent =
    displayName(p) + (p.qty ? ` · ${p.qty}` : '');
  $('#expectedMeta').innerHTML = `Now <strong class="modalprice">${inr(p.price)}</strong>` +
    (p.expectedPrice != null ? ` · usually ${inr(p.expectedPrice)}` : '') +
    (p.historyMin != null ? ` · lowest ${inr(p.historyMin)}` : '');
  $('#expectedLabel').textContent = admin
    ? 'Admin suggested price (₹)' : 'Your expected price (₹)';
  $('#expectedNote').textContent = admin
    ? 'As admin, this is also shown to others as “Admin suggested”. ' +
      'It does not move items into their Waiting section. ' +
      'Minimum ₹1, or 0 if not worth buying at all.'
    : suggested != null && own == null
      ? `Admin suggested: ${suggested === 0 ? '🚫 not worth it' : inr(suggested)}. ` +
        'Saving sets your own expected price. Minimum ₹1, or 0 if not worth it.'
      : 'Minimum ₹1, or 0 if it is not worth buying at all. ' +
        'Above your price, the item waits in 🎯 Waiting for your price.';
  const chips = [5, 10, 20].map(pct => {
    const v = Math.max(1, Math.round(p.price * (100 - pct) / 100));
    return `<button type="button" class="modalchip" data-value="${v}"
      aria-pressed="false">-${pct}% ${inr(v)}</button>`;
  }).join('') +
    '<button type="button" class="modalchip notworth" data-value="0" ' +
    'aria-pressed="false">🚫 Not worth</button>';
  $('#expectedChips').innerHTML = chips;
  document.querySelectorAll('#expectedChips .modalchip').forEach(c =>
    c.onclick = () => setExpectedInput(c.dataset.value));
  const clear = $('#expectedClear');
  clear.hidden = own == null;
  clear.textContent = admin ? 'Clear suggested price' : 'Clear expected price';
  $('#expectedBackdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  setExpectedInput(own ?? suggested ?? '');
}
$('#expectedCancel').onclick = closeExpectedModal;
$('#expectedBackdrop').addEventListener('click', e => {
  if (e.target === e.currentTarget) closeExpectedModal(); // backdrop only
});
document.addEventListener('keydown', e => {
  if (!expectedTarget) return;
  if (e.key === 'Escape') return closeExpectedModal();
  if (e.key !== 'Tab') return;
  // Keep Tab focus inside the dialog.
  const els = [...document.querySelectorAll(
    '#expectedBackdrop button:not([hidden]), #expectedBackdrop input')];
  const first = els[0], last = els[els.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault(); last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault(); first.focus();
  }
});
$('#expectedInput').addEventListener('input', () => {
  expectedError(''); syncExpectedChips();
});
async function saveExpected(value) {
  const save = $('#expectedSave');
  save.disabled = true; save.textContent = 'Saving…';
  try {
    if (!await putPref(expectedTarget.fsn, { expectedPrice: value })) return;
    toast(value === null
      ? (isAdmin() ? 'Suggested price cleared' : 'Expected price cleared')
      : value === 0 ? '🚫 Marked not worth it (₹1)'
      : `${isAdmin() ? 'Admin suggested' : 'Expected'} price set: ${inr(Math.max(1, value))}`);
    closeExpectedModal();
    loadDeals();
  } finally {
    save.disabled = false; save.textContent = 'Save';
  }
}
$('#expectedForm').addEventListener('submit', e => {
  e.preventDefault();
  if (!expectedTarget) return;
  const raw = $('#expectedInput').value.trim();
  const value = Number(raw);
  if (raw === '' || !Number.isFinite(value) || value < 0 ||
      (value > 0 && value < 1))
    return expectedError('Enter ₹1 or more, or 0 if not worth buying at all.');
  saveExpected(value);
});
$('#expectedClear').onclick = () => expectedTarget && saveExpected(null);
document.addEventListener('click', async (e) => {
  const track = e.target.closest('.trackBtn');
  const uninterest = e.target.closest('.uninterestBtn');
  const edit = e.target.closest('.editBtn');
  if (!track && !uninterest && !edit) return;
  if (!me) return needLogin(
    track ? 'track this item'
      : uninterest ? 'hide uninterested items'
      : 'set your expected price',
    track || uninterest || edit);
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
  openExpectedModal(p, edit);
});

let alertsCache = [];
async function loadAlerts() {
  if (!me) return;
  const d = await api('/api/alerts').catch(() => null);
  if (!d) return;
  alertsCache = d.alerts || [];
  $('#bellCount').textContent = d.unseen ? `(${d.unseen})` : '';
  $('#bellBtn').classList.toggle('has-unseen', !!d.unseen);
  renderAlerts();
}
function renderAlerts() {
  const el = $('#alertsPanel');
  if (el.hidden) return;
  el.innerHTML = '<div class="alertsbox"><h2>🔔 Price alerts ' +
    '<button type="button" class="ghost smallbtn" id="alertsSeen">Mark all seen</button></h2>' +
    (alertsCache.length ? alertsCache.map(x =>
      `<div class="alertrow${x.seen ? ' seen' : ''}">${x.type === 'at_price' ? '✅ At your price' : '📉 Price drop'}: ` +
      `<strong>${esc(displayName(x))}</strong> ${esc(x.qty || '')} — ${inr(x.prevPrice)} → <strong>${inr(x.price)}</strong>` +
      (x.expected != null ? ` (expected ${inr(x.expected)})` : '') +
      ` <span class="dcat">${new Date(x.at).toLocaleString('en-IN')}</span></div>`).join('')
      : '<p class="empty">No alerts yet — track items or set expected prices.</p>') + '</div>';
  const b = $('#alertsSeen');
  if (b) b.onclick = async () => {
    await fetch(BASE + '/api/alerts/seen', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: '{}' });
    loadAlerts();
  };
}
$('#bellBtn').onclick = () => {
  const el = $('#alertsPanel'); el.hidden = !el.hidden; renderAlerts();
};
// Dark/bright toggle (v2.3): icon rotates + scales on toggle (glyph
// swaps mid-flip, while shrunk), gently spins/pulses once on page
// load/refresh, and page colours cross-fade instead of snapping.
// Colour transitions are scoped to .theme-animating (added only for
// the toggle) so initial load and other animations are untouched.
// prefers-reduced-motion: instant swap, no animation at all.
const themeBtn = $('#themeBtn'), themeIcon = $('#themeIcon');
const reducedMotion = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches;
function renderThemeIcon() {
  const dark = document.documentElement.dataset.theme === 'dark';
  themeIcon.textContent = dark ? '☀️' : '🌙';
  themeBtn.setAttribute('aria-pressed', String(dark));
  themeBtn.title = dark ? 'Switch to bright mode' : 'Switch to dark mode';
}
renderThemeIcon();
if (!reducedMotion()) {
  requestAnimationFrame(() => themeIcon.classList.add('theme-intro'));
  themeIcon.addEventListener('animationend', e => {
    if (e.animationName === 'themeintro')
      themeIcon.classList.remove('theme-intro');
  });
}
let themeSwapTimer = null, themeAnimTimer = null;
themeBtn.onclick = () => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  try { localStorage.setItem('deals-theme', dark ? 'dark' : 'light'); } catch {}
  if (reducedMotion()) {
    document.documentElement.dataset.theme = dark ? 'dark' : '';
    renderThemeIcon();
    return;
  }
  const root = document.documentElement;
  root.classList.add('theme-animating');
  root.dataset.theme = dark ? 'dark' : '';
  themeBtn.setAttribute('aria-pressed', String(dark));
  themeBtn.title = dark ? 'Switch to bright mode' : 'Switch to dark mode';
  // Restart the flip even on rapid clicks; swap glyph mid-animation.
  themeIcon.classList.remove('theme-intro', 'theme-flip');
  void themeIcon.offsetWidth;
  themeIcon.classList.add('theme-flip');
  clearTimeout(themeSwapTimer);
  themeSwapTimer = setTimeout(renderThemeIcon, 180);
  clearTimeout(themeAnimTimer);
  themeAnimTimer = setTimeout(() => {
    root.classList.remove('theme-animating');
    themeIcon.classList.remove('theme-flip');
  }, 480);
};
$('#exportBtn').onclick = () => { location.href = BASE + '/api/export'; };
// Keyboard: / focuses search, Esc clears it (outside modal/inputs).
document.addEventListener('keydown', e => {
  const tag = document.activeElement?.tagName;
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag);
  if (e.key === '/' && !typing && !expectedTarget && $('#signinBackdrop').hidden) {
    e.preventDefault(); $('#q').focus(); $('#q').select();
  } else if (e.key === 'Escape' && document.activeElement === $('#q')) {
    $('#q').value = ''; page = 1; loadDeals(); $('#q').blur();
  }
});
async function loadPortals() {
  const d = await api('/api/portals');
  $('#portals').innerHTML = d.portals.map(p =>
    `<button type="button" class="portal${p.id === portal ? ' active' : ''}"
      ${p.enabled ? '' : 'disabled'} data-portal="${p.id}">${esc(p.name)}` +
      (p.enabled ? '' : ' <small>coming soon</small>') + '</button>').join('');
  document.querySelectorAll('.portal:not([disabled])').forEach(b =>
    b.onclick = () => { portal = b.dataset.portal; page = 1; loadPortals(); loadDeals(); });
}

async function loadLogs() {
  if (!isAdmin()) return; // server also enforces admin-only /api/logs
  const r = await fetch(BASE + '/api/logs?limit=60');
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    $('#logBox').textContent = d.error || `Could not load logs (${r.status})`;
    return;
  }
  const rows = [...(d.logs || [])].reverse(); // newest first in the tab
  $('#logBox').textContent = rows.length
    ? rows.map(l => `${l.t} [${l.level}] ${l.msg}`).join('\n')
    : 'No logs yet.';
}

let timer;
['#q', '#category', '#band', '#sort', '#trackedOnly', '#showUninterested'].forEach(s =>
  $(s).addEventListener('input', () => {
    page = 1; // any filter/search change starts again from page 1
    clearTimeout(timer); timer = setTimeout(loadDeals, 250);
  }));
// Verdict chips: single-select, same `verdict` param as the old dropdown.
document.querySelectorAll('.verdictchip').forEach(chip =>
  chip.onclick = () => {
    if (chip.dataset.verdict === verdict) return;
    verdict = chip.dataset.verdict;
    document.querySelectorAll('.verdictchip').forEach(c => {
      const on = c === chip;
      c.classList.toggle('active', on);
      c.setAttribute('aria-pressed', String(on));
    });
    page = 1;
    loadDeals();
  });
$('#logsBtn').onclick = loadLogs;
$('#tabDealsBtn').onclick = () => showTab('deals');
$('#tabLogsBtn').onclick = () => showTab('logs');

// Remember Waiting/Steals open/closed across re-renders (toggle doesn't bubble,
// so listen in capture phase).
document.addEventListener('toggle', e => {
  if (e.target.id === 'waitingBox') waitingOpen = e.target.open;
  if (e.target.id === 'stealsBox') stealsOpen = e.target.open;
}, true);
// Enter in search blurs it, so a still-focused input can't pull the
// scroll position back to the top while browsing results.
$('#q').addEventListener('keydown', e => {
  if (e.key === 'Enter') e.target.blur();
});
// Sticky filter+pager bar: compact the inner bar once it sticks, but
// lock the outer height first so document flow height never changes
// (see style.css scroll-jump note). Without the lock, compacting
// shifted content, re-triggered the sentinel and scroll-anchored to
// the focused search input — scrolling after a search jumped to top.
const stickyBar = $('#stickyBar'), stickySentinel = $('#stickySentinel');
if (stickyBar && stickySentinel && 'IntersectionObserver' in window) {
  const syncStickyOffset = () =>
    document.documentElement.style.setProperty(
      '--sticky-offset', stickyOffset() + 'px');
  new IntersectionObserver(([e]) => {
    const stuck = !e.isIntersecting && e.boundingClientRect.top < 0;
    if (stuck === stickyBar.classList.contains('stuck')) return;
    if (stuck) stickyBar.style.height = stickyBar.offsetHeight + 'px';
    stickyBar.classList.toggle('stuck', stuck);
    if (!stuck) {
      stickyBar.style.height = '';
      stickyBar.classList.remove('bar-hidden');
    }
    syncStickyOffset();
  }).observe(stickySentinel);
  // Hide on scroll-down / show on scroll-up (v2.1): only the inner bar
  // slides (transform), outer height stays locked, so no layout shift
  // or jump. Small delta threshold avoids flicker; never hide while
  // focus is inside the bar (typing in search) or during a page-change
  // scroll; always show near the top.
  let lastScrollY = window.scrollY, scrollTicking = false;
  window.addEventListener('scroll', () => {
    if (scrollTicking) return;
    scrollTicking = true;
    requestAnimationFrame(() => {
      scrollTicking = false;
      const y = window.scrollY, dy = y - lastScrollY;
      if (Math.abs(dy) < 8) return;
      lastScrollY = y;
      if (!stickyBar.classList.contains('stuck') || y < 120 ||
          Date.now() < suppressBarHideUntil ||
          stickyBar.contains(document.activeElement)) {
        stickyBar.classList.remove('bar-hidden');
        return;
      }
      stickyBar.classList.toggle('bar-hidden', dy > 0);
    });
  }, { passive: true });
  // A resize while unstuck needs no lock; while stuck keep the locked
  // height (flow stability beats exactness) until back at the top.
  window.addEventListener('resize', () => {
    if (!stickyBar.classList.contains('stuck')) stickyBar.style.height = '';
    syncStickyOffset();
  });
  syncStickyOffset();
}

initAuth().then(() => { loadPortals(); loadDeals(); }); // logs load on admin tab open

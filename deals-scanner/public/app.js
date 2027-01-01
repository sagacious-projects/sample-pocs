// Deals Scanner frontend — prefix-aware (works standalone and under the
// gateway at /deals-scanner/).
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

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2600);
}

function row(p) {
  const [label, cls] = VERDICT[p.verdict] || VERDICT.ok;
  return `<div class="deal">
    <div class="dealmain">
      <div class="dname">${esc(p.brand)} ${esc(p.name)} <span class="qty">${esc(p.qty)}</span></div>
      <div class="dcat">${esc(p.cat)} · history: ${p.historyPoints} pts` +
      (p.expectedPrice != null ? ` · usually ${inr(p.expectedPrice)}` : '') +
      (p.historyMin != null ? ` · lowest ${inr(p.historyMin)}` : '') + `</div>
    </div>
    <div class="dprice"><strong>${inr(p.price)}</strong>
      <span class="mrp">${inr(p.mrp)}</span>
      <span class="off">${p.off}% off</span></div>
    <div class="dverdict"><span class="badge ${cls}">${label}</span>` +
      (p.thresholdPrice != null
        ? `<div class="thresh">buy ≤ ${inr(p.thresholdPrice)}</div>` : '') +
    `</div></div>`;
}

async function loadDeals() {
  const params = new URLSearchParams({
    portal, category: $('#category').value, minOff: $('#band').value,
    verdict: $('#verdict').value, q: $('#q').value.trim(), limit: 300,
  });
  const d = await api('/api/deals?' + params);
  const cat = $('#category'), keep = cat.value;
  cat.innerHTML = '<option value="">All categories</option>' +
    d.categories.map(c => `<option${c === keep ? ' selected' : ''}>${esc(c)}</option>`).join('');
  $('#meta').textContent = `${d.count} deals · last scan ` +
    (d.lastScanAt ? new Date(d.lastScanAt).toLocaleString('en-IN') : 'never') +
    (d.lastScanSource ? ` (${d.lastScanSource})` : '');
  const steals = d.deals.filter(p => p.verdict === 'steal');
  $('#steals').innerHTML = steals.length
    ? `<h2>🔥 Steal deals (${steals.length})</h2>` + steals.map(row).join('') : '';
  $('#deals').innerHTML = d.deals.length
    ? `<h2>Deals (${d.count}${d.returned < d.count ? `, showing ${d.returned}` : ''})</h2>` +
      d.deals.map(row).join('')
    : '<p class="empty">No deals match. Try a wider filter, or run a scan.</p>';
}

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
['#q', '#category', '#band', '#verdict'].forEach(s =>
  $(s).addEventListener('input', () => {
    clearTimeout(timer); timer = setTimeout(loadDeals, 250);
  }));
$('#logsBtn').onclick = loadLogs;
$('#scanBtn').onclick = async () => {
  toast('Scanning…');
  const r = await fetch(BASE + '/api/scan', { method: 'POST' }).then(x => x.json());
  toast(r.ok ? `Scan done: ${r.fetched} products` : 'Scan fetched nothing — see logs');
  loadDeals(); loadLogs();
};

loadPortals(); loadDeals(); loadLogs();

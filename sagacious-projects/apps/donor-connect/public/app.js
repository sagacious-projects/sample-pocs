// Donor Connect frontend — prefix-aware (gateway /donor-connect/).
const BASE = location.pathname.replace(/\/(index\.html)?$/, '');
const api = (p, opts) => fetch(BASE + p, opts).then(async r => {
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
  return d;
});
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const GROUPS = ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'];
let me = null;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3200);
}
function fillGroups(sel, placeholder) {
  sel.innerHTML = (placeholder ? `<option value="">${placeholder}</option>` : '') +
    GROUPS.map(g => `<option>${g}</option>`).join('');
}

// ---- Auth ----
async function initAuth() {
  me = await api('/api/me').catch(() => null);
  renderAuth();
  if (!me) {
    const { googleClientId } = await api('/api/config').catch(() => ({}));
    if (googleClientId) {
      const render = () => {
        google.accounts.id.initialize({ client_id: googleClientId,
          callback: async (resp) => {
            try {
              me = await api('/api/auth/google', { method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ credential: resp.credential }) });
              me = await api('/api/me');
              renderAuth(); loadAll();
              toast('Signed in' + (me.role === 'admin' ? ' (admin)' : ''));
            } catch (e) { toast(e.message); }
          } });
        google.accounts.id.renderButton($('#googleBtn'),
          { theme: 'outline', size: 'medium', text: 'signin_with' });
      };
      const wait = () => window.google?.accounts ? render() : setTimeout(wait, 200);
      wait();
    }
  }
}
function renderAuth() {
  $('#whoami').innerHTML = me
    ? `${esc(me.name)} <span class="role ${esc(me.role)}">${esc(me.role)}</span>` : '';
  $('#googleBtn').hidden = !!me;
  $('#logout').hidden = !me;
  $('#adminTab').hidden = !(me && me.role === 'admin');
  if (me?.donor) {
    const f = $('#donorForm');
    for (const k of ['name', 'bloodGroup', 'pincode', 'city', 'phone', 'lastDonationDate'])
      if (f.elements[k] && me.donor[k] != null) f.elements[k].value = me.donor[k];
    f.elements.available.checked = !!me.donor.available;
    f.elements.consent.checked = true;
  }
}
$('#logout').onclick = async () => {
  await fetch(BASE + '/api/auth/logout', { method: 'POST' });
  location.href = BASE + '/?fresh=' + Date.now();
};
function needLogin() {
  if (me) return false;
  toast('Sign in with Google first');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  return true;
}

// ---- Landing: live stats + map ----
let map = null, mapLayers = [], userPos = null, landingData = null;
const HYD = { lat: 17.3850, lng: 78.4867 };
function haversineKm(a, b) {
  const R = 6371, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
const distLabel = km => km < 1 ? Math.round(km * 1000) + ' m' : km.toFixed(1) + ' km';
function nearestList(items, pos, render) {
  return items.filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lng))
    .map(x => ({ ...x, km: haversineKm(pos, x) }))
    .sort((a, b) => a.km - b.km).slice(0, 5).map(render).join('') ||
    '<p class="empty">None yet.</p>';
}
function renderNearest() {
  if (!landingData) return;
  const pos = userPos || HYD;
  const where = userPos ? 'near you' : 'from Hyderabad centre';
  $('#nearestHospTitle').textContent = `Hospitals & blood banks ${where}`;
  $('#nearestReqTitle').textContent = `Open requests ${where}`;
  $('#nearestHospitals').innerHTML = nearestList(landingData.hospitals, pos, h =>
    `<div class="near">${h.type === 'blood_bank' ? '🏦' : '🏥'} <b>${esc(h.name)}</b>
     <div class="meta">${esc(h.pincode)} · ${distLabel(h.km)} ·
     <a href="${esc(h.mapsUrl)}" target="_blank" rel="noopener">Map ↗</a></div></div>`);
  $('#nearestRequests').innerHTML = nearestList(landingData.stats.openRequestMarkers, pos, r =>
    `<div class="near">🩸 <b>${esc(r.bloodGroup)}</b> · ${r.unitsRemaining}/${r.unitsNeeded} unit(s) still needed
     <div class="meta">${esc(r.hospitalName)} · ${esc(r.pincode)} · ~${distLabel(r.km)} (approx.) ·
     <a href="${esc(r.mapsUrl)}" target="_blank" rel="noopener">Map ↗</a></div></div>`);
}
function pinIcon(cls, label) {
  return L.divIcon({ className: '', html: `<div class="pin ${cls}">${esc(label)}</div>`,
    iconSize: [34, 30], iconAnchor: [17, 15] });
}
function renderMap() {
  const el = $('#map');
  if (!window.L) { // CDN blocked/offline: list fallback still works
    el.innerHTML = '<div class="mapfallback">Map could not load — use the lists below.</div>';
    return;
  }
  if (!map) {
    map = L.map(el).setView([HYD.lat, HYD.lng], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
  }
  mapLayers.forEach(l => l.remove()); mapLayers = [];
  const add = (lat, lng, icon, html) => {
    const m = L.marker([lat, lng], { icon }).addTo(map).bindPopup(html);
    mapLayers.push(m); return m;
  };
  for (const h of landingData.hospitals)
    if (Number.isFinite(h.lat))
      add(h.lat, h.lng, pinIcon(h.type === 'blood_bank' ? 'bank' : 'hosp',
        h.type === 'blood_bank' ? '🏦' : '🏥'),
        `<b>${esc(h.name)}</b><br>${h.type === 'blood_bank' ? 'Blood bank' : 'Hospital'}` +
        ` · ${esc(h.pincode)} ${esc(h.city || '')}` +
        (h.phone ? `<br>📞 ${esc(h.phone)}` : '') +
        `<br><a href="${esc(h.mapsUrl)}" target="_blank" rel="noopener">Open in maps ↗</a>`);
  for (const r of landingData.stats.openRequestMarkers)
    add(r.lat, r.lng, pinIcon('req', r.bloodGroup),
      `<b>🩸 ${esc(r.bloodGroup)} — ${r.unitsRemaining}/${r.unitsNeeded} unit(s) still needed</b>` +
      `<br>${esc(r.hospitalName)} · ${esc(r.pincode)} (approx. location)` +
      (r.neededBy ? `<br>Needed by ${esc(String(r.neededBy).replace('T', ' '))}` : '') +
      `<br>Sign in below to volunteer.`);
  if (userPos) add(userPos.lat, userPos.lng, pinIcon('me', '📍'), 'You are here');
  setTimeout(() => map.invalidateSize(), 100);
}
async function loadLanding() {
  try {
    const [stats, hosp] = await Promise.all([api('/api/stats'), api('/api/hospitals')]);
    landingData = { stats, hospitals: hosp.hospitals };
    const cards = [
      [stats.openRequests, 'open requests'],
      [stats.unitsRemaining, `units still needed (of ${stats.unitsNeeded})`],
      [stats.availableDonors, `available donors (${stats.registeredDonors} registered)`],
      [stats.hospitalsAndBloodBanks, `hospitals & blood banks (${stats.bloodBanks} blood banks)`],
      [stats.fulfilledRequests, 'requests fulfilled'],
    ];
    $('#statCards').innerHTML = cards.map(([n, label]) =>
      `<div class="stat"><b>${n}</b><span>${esc(label)}</span></div>`).join('');
    $('#groupStats').innerHTML = GROUPS.map(g => {
      const r = stats.requestsByGroup[g] || { requests: 0, unitsRemaining: 0 };
      return `<span class="chip"><b>${g}</b> ${r.requests} req · ${r.unitsRemaining} units · ` +
        `${stats.availableDonorsByGroup[g] || 0} donors</span>`;
    }).join('');
    $('#areaStats').textContent = stats.requestsByPincodeArea.length
      ? 'Open requests by pincode area: ' + stats.requestsByPincodeArea
          .map(a => `${a.key} — ${a.requests} (${a.unitsRemaining} units)`).join(' · ')
      : 'No open requests right now.';
    renderMap(); renderNearest();
  } catch (e) {
    $('#statCards').innerHTML = '<p class="empty">Live stats unavailable right now.</p>';
    $('#map').innerHTML = '<div class="mapfallback">Map unavailable — see hospitals list below.</div>';
  }
}
$('#locateBtn').onclick = () => {
  if (!navigator.geolocation) return toast('Location not supported on this device');
  toast('Finding your location…');
  navigator.geolocation.getCurrentPosition(pos => {
    userPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    if (map) { map.setView([userPos.lat, userPos.lng], 13); renderMap(); }
    renderNearest();
    toast('Showing nearest to you');
  }, () => toast('Location permission denied — showing Hyderabad centre'),
  { timeout: 10000, maximumAge: 300000 });
};

// ---- Tabs ----
$('#tabs').addEventListener('click', e => {
  const btn = e.target.closest('[data-tab]');
  if (!btn) return;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === btn));
  for (const name of ['requests', 'donate', 'hospitals', 'admin'])
    $('#tab-' + name).hidden = name !== btn.dataset.tab;
  if (btn.dataset.tab === 'admin') loadAdmin();
  if (btn.dataset.tab === 'hospitals') loadHospitals();
});

// ---- Requests ----
function requestCard(r, adminView) {
  const f = r.fulfilment;
  const pct = Math.min(100, Math.round(f.unitsFulfilled / f.unitsNeeded * 100));
  const responses = (r.responses || []).filter(x => x.stage !== 'withdrawn')
    .map(x => `<div class="resp">🩸 ${esc(x.donorName)} (${esc(x.donorBloodGroup || '')})
      · ${x.unitsPledged} unit(s) · <b>${esc(x.stage)}</b>
      ${x.donorPhone ? '· 📞 ' + esc(x.donorPhone) : ''}
      ${r.isMine && x.stage === 'responded'
        ? `<button class="smallbtn ghost" data-stage="confirmed" data-resp="${x.id}">Confirm</button>` : ''}
      ${(x.isMe || r.isMine) && ['responded', 'confirmed'].includes(x.stage)
        ? `<button class="smallbtn ghost" data-stage="donated" data-resp="${x.id}">Mark donated</button>` : ''}
      ${x.isMe && ['responded', 'confirmed'].includes(x.stage)
        ? `<button class="smallbtn ghost" data-stage="withdrawn" data-resp="${x.id}">Withdraw</button>` : ''}
      </div>`).join('');
  return `<article class="card">
    <div class="cardhead"><span class="group">${esc(r.bloodGroup)}</span>
      <div><b>${esc(r.hospitalName)}</b> · ${esc(r.pincode)} ${esc(r.city || '')}
      <div class="meta">${r.unitsNeeded} unit(s) needed
        ${r.neededBy ? '· by ' + esc(String(r.neededBy).replace('T', ' ')) : ''}
        · <span class="badge ${esc(r.status)}">${esc(r.status.replace('_', ' '))}</span>
        ${r.pincodeScore ? '· match ' + r.pincodeScore : ''}</div></div></div>
    ${r.patientName ? `<div>Patient: ${esc(r.patientName)}</div>` : ''}
    ${r.notes ? `<div class="meta">${esc(r.notes)}</div>` : ''}
    <div class="bar"><span style="width:${pct}%"></span></div>
    <div class="meta">Fulfilled ${f.unitsFulfilled}/${f.unitsNeeded}
      (donated ${f.unitsDonated} + blood bank ${f.unitsFromBloodBanks})
      · pledged ${f.unitsPledged} · remaining ${f.unitsRemaining}</div>
    <div class="meta">${r.contactPhone
      ? '📞 ' + esc(r.contactPhone)
      : 'Contact hidden until you volunteer'} ·
      <a href="${esc(r.mapsUrl)}" target="_blank" rel="noopener">Map ↗</a></div>
    ${responses}
    <div class="actions">
      ${r.status === 'open' && !r.isMine
        ? `<button class="smallbtn" data-respond="${r.id}">I can donate</button>` : ''}
      ${r.isMine && ['pending_approval', 'open'].includes(r.status)
        ? `<button class="smallbtn ghost" data-cancel="${r.id}">Cancel request</button>
           <button class="smallbtn ghost" data-contrib="${r.id}">+ Blood-bank units</button>` : ''}
      ${adminView && r.status === 'pending_approval'
        ? `<button class="smallbtn" data-admin="approve" data-id="${r.id}">Approve</button>
           <button class="smallbtn ghost" data-admin="reject" data-id="${r.id}">Reject</button>` : ''}
    </div></article>`;
}
async function loadRequests() {
  if (!me) return;
  const q = new URLSearchParams();
  if ($('#reqPincode').value) q.set('pincode', $('#reqPincode').value);
  if ($('#reqGroup').value) q.set('bloodGroup', $('#reqGroup').value);
  if ($('#reqMine').checked) q.set('mine', '1');
  try {
    const d = await api('/api/requests?' + q);
    $('#requestList').innerHTML = d.requests.length
      ? d.requests.map(r => requestCard(r, false)).join('')
      : '<p class="empty">No approved requests match. Try a wider pincode.</p>';
  } catch (e) { toast(e.message); }
}
$('#reqSearch').onclick = () => { if (!needLogin()) loadRequests(); };
$('#requestForm').onsubmit = async e => {
  e.preventDefault();
  if (needLogin()) return;
  const b = Object.fromEntries(new FormData(e.target));
  b.unitsNeeded = Number(b.unitsNeeded);
  try {
    await api('/api/requests', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    toast('Submitted — visible to donors after admin approval');
    e.target.reset(); $('#reqMine').checked = true; loadRequests();
  } catch (err) { toast(err.message); }
};
document.addEventListener('click', async e => {
  const respond = e.target.closest('[data-respond]');
  const cancel = e.target.closest('[data-cancel]');
  const contrib = e.target.closest('[data-contrib]');
  const stage = e.target.closest('[data-stage]');
  const admin = e.target.closest('[data-admin]');
  try {
    if (respond) {
      const units = prompt('Units you can donate (1-5)', '1');
      if (!units) return;
      await api(`/api/requests/${respond.dataset.respond}/respond`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unitsPledged: Number(units) }) });
      toast('Thank you! Contact details are now shared for this request.');
    } else if (cancel) {
      if (!confirm('Cancel this request?')) return;
      await api(`/api/requests/${cancel.dataset.cancel}/cancel`, { method: 'POST' });
    } else if (contrib) {
      const units = prompt('Units received from a blood bank', '1');
      if (!units) return;
      const sourceName = prompt('Blood bank name', '') || 'Blood bank';
      await api(`/api/requests/${contrib.dataset.contrib}/contributions`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ units: Number(units), sourceName }) });
    } else if (stage) {
      await api(`/api/responses/${stage.dataset.resp}`, { method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage: stage.dataset.stage }) });
    } else if (admin) {
      await api(`/api/admin/requests/${admin.dataset.id}`, { method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: admin.dataset.admin }) });
      loadAdmin();
    } else return;
    loadRequests();
  } catch (err) { toast(err.message); }
});

// ---- Donors ----
$('#donorForm').onsubmit = async e => {
  e.preventDefault();
  if (needLogin()) return;
  const b = Object.fromEntries(new FormData(e.target));
  b.available = e.target.elements.available.checked;
  b.consent = e.target.elements.consent.checked;
  try {
    const d = await api('/api/donors/me', { method: 'PUT',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    me.donor = d.donor;
    toast('Donor profile saved. Your phone stays private.');
  } catch (err) { toast(err.message); }
};
async function loadDonors() {
  if (needLogin()) return;
  const q = new URLSearchParams();
  if ($('#donorPincode').value) q.set('pincode', $('#donorPincode').value);
  if ($('#donorForGroup').value) q.set('forGroup', $('#donorForGroup').value);
  try {
    const d = await api('/api/donors?' + q);
    $('#donorList').innerHTML = d.donors.length ? d.donors.map(x =>
      `<article class="card"><div class="cardhead"><span class="group">${esc(x.bloodGroup)}</span>
       <div><b>${esc(x.name)}</b>${x.isMe ? ' (you)' : ''}
       <div class="meta">${esc(x.pincode)} ${esc(x.city || '')}
       ${x.pincodeScore ? '· match ' + x.pincodeScore : ''}
       ${x.lastDonationDate ? '· last donated ' + esc(x.lastDonationDate) : ''}
       · ${x.phone ? '📞 ' + esc(x.phone) : 'phone private'}</div></div></div></article>`).join('')
      : '<p class="empty">No available donors match yet.</p>';
  } catch (e) { toast(e.message); }
}
$('#donorSearch').onclick = loadDonors;

// ---- Hospitals ----
async function loadHospitals() {
  const q = new URLSearchParams();
  if ($('#hospQ').value) q.set('q', $('#hospQ').value);
  if ($('#hospPincode').value) q.set('pincode', $('#hospPincode').value);
  if ($('#hospType').value) q.set('type', $('#hospType').value);
  try {
    const d = await api('/api/hospitals?' + q);
    $('#hospitalList').innerHTML = d.hospitals.length ? d.hospitals.map(h =>
      `<article class="card"><b>${h.type === 'blood_bank' ? '🏦' : '🏥'} ${esc(h.name)}</b>
       <div class="meta">${esc(h.pincode)} ${esc(h.city || '')}
       ${h.phone ? '· 📞 ' + esc(h.phone) : ''}
       · <a href="${esc(h.mapsUrl)}" target="_blank" rel="noopener">Map ↗</a></div></article>`).join('')
      : '<p class="empty">No hospitals match.</p>';
  } catch (e) { toast(e.message); }
}
$('#hospSearch').onclick = loadHospitals;

// ---- Admin ----
async function loadAdmin() {
  if (!me || me.role !== 'admin') return;
  try {
    const o = await api('/api/admin/overview');
    $('#adminOverview').textContent =
      `${o.users} users · ${o.availableDonors}/${o.donors} donors available · ` +
      `${o.pendingApproval} pending · ${o.open} open · ${o.fulfilled} fulfilled · ` +
      `${o.hospitals} hospitals/blood banks · ${o.responses} responses`;
    const d = await api('/api/admin/requests?status=pending_approval');
    $('#pendingList').innerHTML = d.requests.length
      ? d.requests.map(r => requestCard(r, true)).join('')
      : '<p class="empty">Nothing pending.</p>';
    const a = await api('/api/admin/audit?limit=60');
    $('#auditBox').textContent = a.audit.map(x =>
      `${x.t} ${x.actor} ${x.action} ${x.detail}`).join('\n') || 'No audit entries.';
  } catch (e) { toast(e.message); }
}
$('#hospitalForm').onsubmit = async e => {
  e.preventDefault();
  try {
    await api('/api/hospitals', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });
    toast('Added'); e.target.reset(); loadAdmin(); loadHospitals();
  } catch (err) { toast(err.message); }
};
$('#importForm').onsubmit = async e => {
  e.preventDefault();
  try {
    const d = await api('/api/hospitals/import', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csv: e.target.elements.csv.value }) });
    toast(`Imported ${d.added}, skipped ${d.skipped}`); loadAdmin(); loadHospitals();
  } catch (err) { toast(err.message); }
};

function loadAll() { loadLanding(); loadRequests(); loadHospitals(); if (me?.role === 'admin') loadAdmin(); }
fillGroups($('#reqGroup'), 'Donor group (any)');
fillGroups($('#donorForGroup'), 'For patient group (any)');
fillGroups(document.querySelector('#requestForm [name=bloodGroup]'));
fillGroups(document.querySelector('#donorForm [name=bloodGroup]'));
initAuth().then(loadAll);
setInterval(loadLanding, 60000); // keep landing stats/map live

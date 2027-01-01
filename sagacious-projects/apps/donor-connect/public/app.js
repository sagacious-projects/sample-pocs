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

function loadAll() { loadRequests(); loadHospitals(); if (me?.role === 'admin') loadAdmin(); }
fillGroups($('#reqGroup'), 'Donor group (any)');
fillGroups($('#donorForGroup'), 'For patient group (any)');
fillGroups(document.querySelector('#requestForm [name=bloodGroup]'));
fillGroups(document.querySelector('#donorForm [name=bloodGroup]'));
initAuth().then(loadAll);

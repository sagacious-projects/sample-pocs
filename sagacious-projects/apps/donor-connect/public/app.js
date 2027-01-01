// Donor Connect frontend — prefix-aware (gateway /donor-connect/).
// Page routing: / (home) /request /requests /donate /hospitals /blog
// /blog/<slug> /recognition /about /contact /admin under the mount prefix.
const PAGE_ROUTES = ['request','requests','donate','hospitals','blog',
  'recognition','about','contact','admin'];
const _parts = location.pathname.split('/').filter(Boolean);
const _routeIdx = _parts.findIndex(p => PAGE_ROUTES.includes(p));
const BASE = _routeIdx === -1
  ? location.pathname.replace(/\/(index\.html)?$/, '')
  : (_routeIdx === 0 ? '' : '/' + _parts.slice(0, _routeIdx).join('/'));
const ROUTE = _routeIdx === -1 ? 'home' : _parts[_routeIdx];
const BLOG_KEY = ROUTE === 'blog' && _parts[_routeIdx + 1]
  ? decodeURIComponent(_parts[_routeIdx + 1]) : null;
const PAGE = BLOG_KEY ? 'blogpost'
  : (ROUTE === 'home' && new URLSearchParams(location.search).get('request'))
    ? 'requests' : ROUTE; // ?request=<id> share alias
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
const COMPATIBLE = { 'O-':['O-'], 'O+':['O-','O+'], 'A-':['O-','A-'],
  'A+':['O-','O+','A-','A+'], 'B-':['O-','B-'], 'B+':['O-','O+','B-','B+'],
  'AB-':['O-','A-','B-','AB-'], 'AB+':GROUPS };
const canDonate = (d, r) => (COMPATIBLE[r] || []).includes(d);
const isAdminMe = () => me && (me.role === 'admin' || me.role === 'super');
const roleLabel = r => r === 'super' ? 'super admin'
  : r === 'admin' ? 'community admin' : r;
const DISCLAIMER_SHORT = 'Voluntary unpaid donation only - never pay money, ' +
  'beware scams, verify the patient/hospital letter. Medical decisions ' +
  'are by the hospital. Donor Connect only connects people.';
const badgesHtml = badges => (badges && badges.length)
  ? `<div class="badges">${badges.map(b =>
      `<span class="medal" title="${esc(b.label)}">${esc(b.icon)} ${esc(b.label)}</span>`).join('')}</div>` : '';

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
              renderAuth(); loadAll(); loadSharedRequest();
              toast('Signed in' + (isAdminMe() ? ` (${roleLabel(me.role)})` : ''));
            } catch (e) { toast(e.message); }
          } });
        google.accounts.id.renderButton($('#googleBtn'),
          { theme: 'outline', size: 'medium', text: 'signin_with' });
        const sharedBtn = $('#sharedGoogleBtn');
        if (sharedBtn) google.accounts.id.renderButton(sharedBtn,
          { theme: 'outline', size: 'large', text: 'signin_with' });
      };
      const wait = () => window.google?.accounts ? render() : setTimeout(wait, 200);
      wait();
    }
  }
}
function renderAuth() {
  $('#whoami').innerHTML = me
    ? `${esc(me.name)} <span class="role ${esc(me.role)}">${esc(roleLabel(me.role))}</span>` : '';
  $('#googleBtn').hidden = !!me;
  $('#logout').hidden = !me;
  $('#adminNav').hidden = !isAdminMe();
  renderAdminRequestBox();
  if (me?.donor) {
    const f = $('#donorForm');
    for (const k of ['name', 'bloodGroup', 'pincode', 'city', 'phone', 'lastDonationDate'])
      if (f.elements[k] && me.donor[k] != null) f.elements[k].value = me.donor[k];
    f.elements.available.checked = !!me.donor.available;
    f.elements.consent.checked = true;
    if (f.elements.recognitionOptIn)
      f.elements.recognitionOptIn.checked = !!me.donor.recognitionOptIn;
  }
  renderMyRecognition();
}
function renderMyRecognition() {
  const el = $('#myRecognition');
  if (!el) return;
  if (!me) { el.innerHTML = '<p class="empty">Sign in to see your badges.</p>'; return; }
  const r = me.recognition || me.donor || {};
  el.innerHTML = `<div class="meta">${r.donations || 0} completed donation(s) · ` +
    `${r.volunteerHours || 0} verified volunteer hour(s)</div>` +
    (badgesHtml(r.badges) ||
      '<p class="hint">No badges yet — complete a donation or verified volunteer time to earn your first medal.</p>') +
    (me.donor && !me.donor.recognitionOptIn
      ? '<p class="hint">Tick the Recognition wall opt-in in your donor profile to appear publicly (name + badges only).</p>' : '');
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
function renderAdminRequestBox() {
  const el = $('#adminRequestBox');
  if (!el) return;
  if (!me) {
    el.innerHTML = '<p class="empty">Sign in and register as a donor to request admin role for your area.</p>';
    return;
  }
  if (me.role === 'super') {
    el.innerHTML = '<p>👑 You are the <b>super-admin</b>. Approve community admins on the Admin page.</p>';
    return;
  }
  const r = me.adminRequest;
  if (me.role === 'admin' || r?.status === 'approved') {
    el.innerHTML = `<p>✅ You are a <b>community admin</b>${r ? ` for ${esc(r.area)} (${esc(r.pincode)})` : ''}. ` +
      'You can approve requests and manage hospitals on the Admin page.</p>';
    return;
  }
  if (!me.donor) {
    el.innerHTML = '<p class="empty">Register as a donor above first — community admins are drawn from registered donors.</p>';
    return;
  }
  if (r?.status === 'pending') {
    el.innerHTML = `<p>⏳ Admin request <span class="badge pending">pending</span> for ` +
      `<b>${esc(r.area)}</b> (${esc(r.pincode)}). The super-admin will review it.</p>`;
    return;
  }
  el.innerHTML = `
    ${r ? `<p class="hint">Your previous admin request was ${esc(r.status)}. You can request again.</p>` : ''}
    <p class="hint">Help verify hospital letters and approve requests in your
      area so the community stays self-sufficient.</p>
    <form id="adminRequestForm" class="form">
      <label>Area you cover
        <input name="area" required placeholder="e.g. Kokapet / Narsingi"></label>
      <label>Pincode
        <input name="pincode" inputmode="numeric" maxlength="6" required
          value="${esc(me.donor.pincode || '')}"></label>
      <label>Why do you want to be an admin?
        <textarea name="reason" required minlength="10"
          placeholder="e.g. I coordinate blood requests in our community"></textarea></label>
      <button type="submit">Request admin role</button>
    </form>`;
  $('#adminRequestForm').onsubmit = async e => {
    e.preventDefault();
    try {
      const d = await api('/api/admin-requests', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });
      me.adminRequest = d.adminRequest;
      renderAdminRequestBox();
      toast('Admin request sent — awaiting super-admin approval');
    } catch (err) { toast(err.message); }
  };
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


// ---- Shareable request link ----
const shareLink = r => location.origin + BASE + '/?request=' + r.id;
const waLink = r => 'https://wa.me/?text=' + encodeURIComponent(
  `🩸 Urgent: ${r.bloodGroup} blood needed — ${r.unitsNeeded} unit(s) at ` +
  `${r.hospitalName}, ${r.pincode}${r.city ? ', ' + r.city : ''}. ` +
  `Can you donate? ${shareLink(r)}\nDisclaimer: ${DISCLAIMER_SHORT}`);
function shareButtons(r) {
  return `<div class="actions">
    <a class="btn whatsapp" href="${esc(waLink(r))}" target="_blank" rel="noopener">💬 Share on WhatsApp</a>
    <button type="button" class="ghost smallbtn" data-copy="${esc(shareLink(r))}">🔗 Copy link</button>
  </div><div class="meta shareurl">${esc(shareLink(r))}</div>`;
}
function showSharePanel(r) {
  const el = $('#sharePanel');
  el.hidden = false;
  el.innerHTML = `<h2>✅ Request created — share it now</h2>
    <p><b>${esc(r.bloodGroup)}</b> · ${r.unitsNeeded} unit(s) · ${esc(r.hospitalName)},
    ${esc(r.pincode)}</p>
    ${r.status === 'pending_approval'
      ? '<p class="hint">⏳ Awaiting admin approval — donors can volunteer once approved. You can share the link already.</p>' : ''}
    <p>${letterBadge(r)}</p>
    <p class="hint">Your hospital letter photo stays private — only you and
      the admin can see it.</p>
    <p class="hint disclaimer">Disclaimer: ${esc(DISCLAIMER_SHORT)}</p>
    ${shareButtons(r)}`;
  el.scrollIntoView({ behavior: 'smooth' });
}
// ---- Hospital letter ----
const letterBadge = r => !r.hasHospitalLetter
  ? '<span class="letterbadge none">No hospital letter (older request)</span>'
  : r.hospitalLetterVerified
    ? '<span class="letterbadge">✅ Hospital letter verified by admin</span>'
    : '<span class="letterbadge pending">🏥 Hospital letter attached — awaiting admin verification</span>';
const canViewLetter = r => r.hasHospitalLetter &&
  (r.isMine || isAdminMe() || r.shareLetter);
const letterImg = r => canViewLetter(r)
  ? `<img class="letterimg" alt="Hospital letter" src="${BASE}/api/requests/${r.id}/letter">` : '';

document.addEventListener('click', async e => {
  const copy = e.target.closest('[data-copy]');
  if (!copy) return;
  try { await navigator.clipboard.writeText(copy.dataset.copy); toast('Link copied'); }
  catch { prompt('Copy this link', copy.dataset.copy); }
});

let sharedReq = null;
async function loadSharedRequest() {
  const id = new URLSearchParams(location.search).get('request');
  const el = $('#sharedRequest');
  if (!id) { el.hidden = true; return; }
  el.hidden = false;
  try {
    const d = await api('/api/requests/' + encodeURIComponent(id));
    sharedReq = d.request;
    renderSharedRequest();
  } catch {
    sharedReq = null;
    el.innerHTML = `<article class="card"><h2>🩸 Blood request</h2>
      <p>⏳ This request is awaiting admin approval, or the link is no longer
      active. If you created it, sign in above to see its status.</p>
      <span id="sharedGoogleBtn"></span></article>`;
    if (!me) initAuth();
  }
}
function renderSharedRequest() {
  const r = sharedReq, el = $('#sharedRequest');
  if (!r) return;
  const f = r.fulfilment;
  const mine = (r.responses || []).find(x => x.isMe && x.stage !== 'withdrawn');
  let action = '';
  if (r.status === 'pending_approval')
    action = '<p class="hint">⏳ Awaiting admin approval — donors can volunteer once approved.</p>';
  else if (r.status !== 'open')
    action = `<p class="hint">This request is ${esc(r.status)}.</p>`;
  else if (r.isMine)
    action = '<p class="hint">This is your request.</p>';
  else if (mine)
    action = `<p>✅ You volunteered (${mine.unitsPledged} unit(s), ${esc(mine.stage)}).
      ${r.contactPhone ? 'Requester: 📞 ' + esc(r.contactPhone) : ''}</p>`;
  else if (!me)
    action = `<p><b>Can you donate?</b> Sign in, register as a donor in
      30 seconds, then volunteer.</p><span id="sharedGoogleBtn"></span>`;
  else if (!me.donor)
    action = `<h3>Register as a donor to volunteer</h3>
      <form id="sharedDonorForm" class="form">
        <input name="name" placeholder="Your name" value="${esc(me.name || '')}">
        <label>Your blood group
          <select name="bloodGroup" required></select></label>
        <input name="pincode" inputmode="numeric" maxlength="6" required
          placeholder="Your pincode" value="${esc(r.pincode)}">
        <input name="city" placeholder="City" value="${esc(r.city || 'Hyderabad')}">
        <input name="phone" required placeholder="Phone (shared only with this requester if you volunteer)">
        <label class="check"><input type="checkbox" name="consent" required>
          I consent to being listed (without my phone) for matching</label>
        <button type="submit">Register as donor</button>
      </form>`;
  else if (!canDonate(me.donor.bloodGroup, r.bloodGroup))
    action = `<p>🚫 Your <b>${esc(me.donor.bloodGroup)}</b> blood cannot be given
      to a <b>${esc(r.bloodGroup)}</b> patient. Compatible donor groups:
      ${COMPATIBLE[r.bloodGroup].join(', ')}. Please share this request instead 🙏</p>
      <button type="button" disabled>Volunteer to donate</button>`;
  else if (!me.donor.available)
    action = `<p>Your donor profile is set to unavailable. Mark yourself
      available on the Donate page to volunteer.</p>
      <button type="button" disabled>Volunteer to donate</button>`;
  else
    action = `<p>✅ Your <b>${esc(me.donor.bloodGroup)}</b> blood can help this
      ${esc(r.bloodGroup)} patient.</p>
      <div class="actions"><label>Units
        <input id="pledgeUnits" type="number" min="1" max="5" value="1"></label>
      <button type="button" id="volunteerBtn">🩸 Volunteer to donate</button></div>`;
  el.innerHTML = `<article class="card sharedcard">
    <div class="cardhead"><span class="group">${esc(r.bloodGroup)}</span>
      <div><b>${r.unitsNeeded} unit(s) needed</b> at ${esc(r.hospitalName)}
      <div class="meta">${esc(r.pincode)} ${esc(r.city || '')}
      ${r.neededBy ? '· needed by ' + esc(String(r.neededBy).replace('T', ' ')) : ''}
      · <span class="badge ${esc(r.status)}">${esc(r.status.replace('_', ' '))}</span></div></div></div>
    <div class="meta">Fulfilled ${f.unitsFulfilled}/${f.unitsNeeded} ·
      still needed ${f.unitsRemaining} · compatible donors:
      ${COMPATIBLE[r.bloodGroup].join(', ')} ·
      <a href="${esc(r.mapsUrl)}" target="_blank" rel="noopener">Map ↗</a></div>
    <p>${letterBadge(r)}</p>${letterImg(r)}
    ${action}
    <p class="hint disclaimer">Disclaimer: ${esc(DISCLAIMER_SHORT)}</p>
    <h3>Share this request</h3>${shareButtons(r)}
  </article>`;
  const sel = document.querySelector('#sharedDonorForm [name=bloodGroup]');
  if (sel) { fillGroups(sel); sel.value = r.bloodGroup; }
  const form = $('#sharedDonorForm');
  if (form) form.onsubmit = async e => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(e.target));
    b.available = true; b.consent = e.target.elements.consent.checked;
    try {
      const d = await api('/api/donors/me', { method: 'PUT',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
      me.donor = d.donor; renderAuth(); renderSharedRequest();
      toast(canDonate(d.donor.bloodGroup, r.bloodGroup)
        ? 'Registered — you can volunteer now' : 'Registered as donor');
    } catch (err) { toast(err.message); }
  };
  const vol = $('#volunteerBtn');
  if (vol) vol.onclick = async () => {
    try {
      const d = await api(`/api/requests/${r.id}/respond`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unitsPledged: Number($('#pledgeUnits').value || 1) }) });
      sharedReq = d.request; renderSharedRequest(); loadRequests(); loadLanding();
      toast('Thank you! Contact details are now shared for this request.');
    } catch (err) { toast(err.message); }
  };
  if (!me) initAuth();
}

// ---- Page router ----
const PAGE_TITLES = { home:'Donor Connect', request:'Request Blood',
  requests:'Find Blood', donate:'Donate', hospitals:'Blood Banks',
  blog:'Learn — Blog', blogpost:'Blog', recognition:'Recognition',
  about:'About', contact:'Contact', admin:'Admin' };
function showPage() {
  document.querySelectorAll('.page').forEach(el =>
    el.hidden = el.id !== 'page-' + PAGE);
  document.querySelectorAll('[data-nav]').forEach(el => {
    el.href = BASE + (el.dataset.nav === '/' ? '/' : el.dataset.nav);
    el.classList.toggle('active',
      el.dataset.nav === '/' + ROUTE || (ROUTE === 'home' && el.dataset.nav === '/'));
  });
  document.title = PAGE_TITLES[PAGE] + ' · Donor Connect';
  if (PAGE === 'admin' && !isAdminMe())
    $('#adminOverview').textContent = 'Admins only — sign in with an admin account.';
}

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
    <p>${letterBadge(r)}${r.hasHospitalLetter && r.shareLetter ? ' <span class="meta">(letter shared publicly by admin)</span>' : ''}</p>
    ${letterImg(r)}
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
        ? (me?.donor && !canDonate(me.donor.bloodGroup, r.bloodGroup)
          ? `<button class="smallbtn" disabled title="Your ${esc(me.donor.bloodGroup)} cannot donate to ${esc(r.bloodGroup)}">I can donate (${esc(me.donor.bloodGroup)} ✗)</button>`
          : `<button class="smallbtn" data-respond="${r.id}">I can donate</button>`) : ''}
      ${r.isMine ? shareButtons(r) : ''}
      ${r.isMine && ['pending_approval', 'open'].includes(r.status)
        ? `<button class="smallbtn ghost" data-cancel="${r.id}">Cancel request</button>
           <button class="smallbtn ghost" data-contrib="${r.id}">+ Blood-bank units</button>` : ''}
      ${adminView && r.status === 'pending_approval'
        ? `<button class="smallbtn" data-admin="approve" data-id="${r.id}">Approve</button>
           <button class="smallbtn ghost" data-admin="reject" data-id="${r.id}">Reject</button>` : ''}
      ${adminView && r.hasHospitalLetter
        ? `<button class="smallbtn ghost" data-share-letter="${r.id}" data-value="${r.shareLetter ? '0' : '1'}">${r.shareLetter ? 'Stop sharing letter' : 'Share letter publicly'}</button>` : ''}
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

// Hospital letter photo: resize/compress on-device to JPEG ~1200px so the
// stored data URL stays small (server cap 2 MB decoded).
let letterDataUrl = null;
function clearLetter() {
  letterDataUrl = null;
  $('#letterFile').value = '';
  $('#letterPreview').hidden = true;
  $('#letterImg').removeAttribute('src');
}
$('#letterRemove').onclick = clearLetter;
$('#letterReplace').onclick = () => $('#letterFile').click();
$('#letterFile').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) { toast('Please choose an image of the hospital letter'); clearLetter(); return; }
  try {
    const bmp = await createImageBitmap(file);
    let maxDim = 1200, quality = 0.82, dataUrl = '';
    for (let attempt = 0; attempt < 6; attempt++) {
      const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bmp.width * scale));
      canvas.height = Math.max(1, Math.round(bmp.height * scale));
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      dataUrl = canvas.toDataURL('image/jpeg', quality);
      if (dataUrl.length <= 2 * 1024 * 1024 * 1.37) break; // ~2 MB decoded
      quality = Math.max(0.45, quality - 0.12); maxDim = Math.round(maxDim * 0.8);
    }
    if (dataUrl.length > 2 * 1024 * 1024 * 1.37) {
      toast('Photo is too large even after resizing — try a closer crop');
      clearLetter(); return;
    }
    letterDataUrl = dataUrl;
    $('#letterImg').src = dataUrl;
    $('#letterMeta').textContent =
      `${file.name} · resized to ${Math.round(dataUrl.length * 0.75 / 1024)} KB · private`;
    $('#letterPreview').hidden = false;
  } catch { toast('Could not read that image — try another photo'); clearLetter(); }
});
$('#requestForm').onsubmit = async e => {
  e.preventDefault();
  if (needLogin()) return;
  if (!letterDataUrl) { toast('Hospital letter photo is required'); $('#letterFile').focus(); return; }
  const b = Object.fromEntries(new FormData(e.target));
  b.unitsNeeded = Number(b.unitsNeeded);
  b.hospitalLetterPhoto = letterDataUrl;
  try {
    const d = await api('/api/requests', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    toast('Request created — share the link');
    showSharePanel(d.request);
    e.target.reset(); clearLetter(); setRequestDefaults();
    $('#reqMine').checked = true; loadRequests();
  } catch (err) { toast(err.message); }
};
document.addEventListener('click', async e => {
  const respond = e.target.closest('[data-respond]');
  const cancel = e.target.closest('[data-cancel]');
  const contrib = e.target.closest('[data-contrib]');
  const stage = e.target.closest('[data-stage]');
  const admin = e.target.closest('[data-admin]');
  const shareLetterBtn = e.target.closest('[data-share-letter]');
  const roleBtn = e.target.closest('[data-role-action]');
  const blogBtn = e.target.closest('[data-blog-action]');
  const featureBtn = e.target.closest('[data-blog-feature]');
  const volBtn = e.target.closest('[data-vol-action]');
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
    } else if (shareLetterBtn) {
      await api(`/api/admin/requests/${shareLetterBtn.dataset.shareLetter}`, { method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shareLetter: shareLetterBtn.dataset.value === '1' }) });
      toast(shareLetterBtn.dataset.value === '1'
        ? 'Hospital letter now visible on the share page'
        : 'Hospital letter is private again');
      loadAdmin();
    } else if (roleBtn) {
      if (roleBtn.dataset.roleAction === 'revoke' &&
          !confirm('Revoke this community admin?')) return;
      await api(`/api/admin/admin-requests/${roleBtn.dataset.id}`, { method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: roleBtn.dataset.roleAction }) });
      toast('Admin request ' + roleBtn.dataset.roleAction + 'd');
      loadAdmin();
    } else if (blogBtn) {
      await api(`/api/admin/blog/${blogBtn.dataset.id}`, { method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: blogBtn.dataset.blogAction }) });
      toast('Blog post ' + blogBtn.dataset.blogAction + 'd'); loadAdmin(); loadBlog();
    } else if (featureBtn) {
      const makeFeatured = featureBtn.dataset.blogFeature === '1';
      await api(`/api/admin/blog/${featureBtn.dataset.id}`, { method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ featured: makeFeatured }) });
      toast(makeFeatured ? 'Post featured ⭐' : 'Post unfeatured');
      loadAdmin(); loadBlog();
    } else if (volBtn) {
      await api(`/api/admin/volunteer-hours/${volBtn.dataset.id}`, { method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: volBtn.dataset.volAction }) });
      toast('Volunteer hours ' + volBtn.dataset.volAction + 'ed'); loadAdmin();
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
  b.recognitionOptIn = e.target.elements.recognitionOptIn?.checked === true;
  try {
    const d = await api('/api/donors/me', { method: 'PUT',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    me.donor = d.donor;
    me.recognition = { donations: d.donor.donations,
      volunteerHours: d.donor.volunteerHours, badges: d.donor.badges };
    renderAdminRequestBox(); renderMyRecognition();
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
       · ${x.phone ? '📞 ' + esc(x.phone) : 'phone private'}</div>
       ${badgesHtml(x.badges)}</div></div></article>`).join('')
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
  if (!isAdminMe()) return;
  try {
    const o = await api('/api/admin/overview');
    $('#adminOverview').textContent =
      `${o.users} users · ${o.availableDonors}/${o.donors} donors available · ` +
      `${o.pendingApproval} pending · ${o.open} open · ${o.fulfilled} fulfilled · ` +
      `${o.hospitals} hospitals/blood banks · ${o.responses} responses · ` +
      `${o.communityAdmins || 0} community admins · ${o.pendingBlogPosts || 0} blog pending · ` +
      `${o.pendingVolunteerHours || 0} volunteer-hours pending · ${o.contactMessages || 0} contact messages` +
      (me.role === 'super' ? ` · ${o.pendingAdminRequests || 0} admin requests pending` : '');
    $('#superAdminSection').hidden = me.role !== 'super';
    if (me.role === 'super') {
      const card = (r, actions) => `<article class="card">
        <b>${esc(r.name || '')}</b> <span class="meta">${esc(r.email || '')}</span>
        <span class="badge ${esc(r.status)}">${esc(r.status)}</span>
        <div class="meta">Covers <b>${esc(r.area)}</b> (${esc(r.pincode)})
          ${r.donorBloodGroup ? '· donor ' + esc(r.donorBloodGroup) + ' ' + esc(r.donorPincode || '') : ''}
          · requested ${esc(String(r.createdAt).slice(0, 10))}</div>
        <div>${esc(r.reason)}</div>
        <div class="actions">${actions}</div></article>`;
      const pend = await api('/api/admin/admin-requests?status=pending');
      $('#pendingAdminRequestList').innerHTML = pend.adminRequests.length
        ? pend.adminRequests.map(r => card(r,
            `<button class="smallbtn" data-role-action="approve" data-id="${r.id}">Approve admin</button>
             <button class="smallbtn ghost" data-role-action="reject" data-id="${r.id}">Reject</button>`)).join('')
        : '<p class="empty">No pending admin requests.</p>';
      const appr = await api('/api/admin/admin-requests?status=approved');
      $('#communityAdminList').innerHTML = appr.adminRequests.length
        ? appr.adminRequests.map(r => card(r,
            `<button class="smallbtn ghost" data-role-action="revoke" data-id="${r.id}">Revoke admin</button>`)).join('')
        : '<p class="empty">No community admins yet.</p>';
    }
    const d = await api('/api/admin/requests?status=pending_approval');
    $('#pendingList').innerHTML = d.requests.length
      ? d.requests.map(r => requestCard(r, true)).join('')
      : '<p class="empty">Nothing pending.</p>';
    const all = await api('/api/admin/requests');
    $('#adminRequestList').innerHTML = all.requests.length
      ? all.requests.map(r => requestCard(r, true)).join('')
      : '<p class="empty">No requests yet.</p>';
    const pb = await api('/api/admin/blog?status=pending');
    $('#pendingBlogList').innerHTML = pb.posts.length ? pb.posts.map(post =>
      `<article class="card blogpost"><h3>${esc(post.title)}</h3>
       <div class="meta">${esc(post.authorName)} · ${esc(post.category)} · ${esc(String(post.createdAt).slice(0, 10))}</div>
       <div class="blogbody">${esc(post.body)}</div>
       <div class="actions">
         <button class="smallbtn" data-blog-action="approve" data-id="${post.id}">Approve post</button>
         <button class="smallbtn ghost" data-blog-action="reject" data-id="${post.id}">Reject</button>
       </div></article>`).join('')
      : '<p class="empty">No pending blog posts.</p>';
    const pv = await api('/api/admin/volunteer-hours?status=pending');
    $('#pendingVolunteerList').innerHTML = pv.entries.length ? pv.entries.map(v =>
      `<article class="card"><b>${esc(v.name || '')}</b> · ${v.hours} hour(s)
       <div class="meta">${esc(v.activity)}${v.date ? ' · ' + esc(v.date) : ''} · self-reported</div>
       <div class="actions">
         <button class="smallbtn" data-vol-action="verify" data-id="${v.id}">Verify hours</button>
         <button class="smallbtn ghost" data-vol-action="reject" data-id="${v.id}">Reject</button>
       </div></article>`).join('')
      : '<p class="empty">No pending volunteer hours.</p>';
    const cm = await api('/api/admin/contact');
    $('#contactMessageList').innerHTML = cm.messages.length ? cm.messages.map(m =>
      `<article class="card"><b>${esc(m.name || 'Anonymous')}</b>
       <span class="meta">${esc(m.email || '')} · ${esc(String(m.createdAt).slice(0, 10))}</span>
       <div>${esc(m.message)}</div></article>`).join('')
      : '<p class="empty">No contact messages.</p>';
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

// ---- Blog / recognition / contact ----
const blogCard = post => `<article class="card blogpost${post.featured ? ' featured' : ''}">
  <h3>${post.featured ? '<span class="badge featured">⭐ Featured</span> ' : ''}<a href="${BASE}/blog/${esc(post.slug || post.id)}">${esc(post.title)}</a></h3>
  <div class="meta">${esc(post.authorName)} · ${esc(post.category)} ·
    ${esc(String(post.createdAt).slice(0, 10))}
    ${post.status !== 'approved' ? '· <span class="badge pending">' + esc(post.status) + '</span>' : ''}</div>
  ${(post.tags || []).length ? `<div class="badges">${post.tags.map(tag =>
    `<span class="chip">#${esc(tag)}</span>`).join('')}</div>` : ''}
  <div class="blogbody">${esc(post.body)}</div>
  ${isAdminMe() && post.status === 'approved' ? `<div class="actions">
    <button class="smallbtn ghost" data-blog-feature="${post.featured ? '0' : '1'}"
      data-id="${post.id}">${post.featured ? '☆ Unfeature' : '⭐ Feature'}</button>
  </div>` : ''}</article>`;
async function loadBlog() {
  const q = new URLSearchParams();
  if ($('#blogQ').value.trim()) q.set('q', $('#blogQ').value.trim());
  if ($('#blogCategory').value) q.set('category', $('#blogCategory').value);
  try {
    const d = await api('/api/blog?' + q);
    const featured = d.posts.filter(post => post.featured);
    const rest = d.posts.filter(post => !post.featured);
    $('#blogList').innerHTML = d.posts.length
      ? (featured.length ? '<h3>⭐ Featured</h3>' + featured.map(blogCard).join('') : '') +
        (rest.length ? (featured.length ? '<h3>More posts</h3>' : '') +
          rest.map(blogCard).join('') : '')
      : '<p class="empty">No posts match your search yet.</p>';
  } catch (e) { toast(e.message); }
}
async function loadMyBlog() {
  if (!me) { $('#myBlogPosts').innerHTML = ''; return; }
  try {
    const d = await api('/api/blog?mine=1');
    $('#myBlogPosts').innerHTML = d.posts.length
      ? '<h3>My posts</h3>' + d.posts.map(blogCard).join('') : '';
  } catch { /* ignore */ }
}
$('#blogSearch').onclick = loadBlog;
let blogTimer;
$('#blogQ').addEventListener('input', () => {
  clearTimeout(blogTimer); blogTimer = setTimeout(loadBlog, 300);
});
$('#blogCategory').addEventListener('change', loadBlog);
$('#blogForm').onsubmit = async e => {
  e.preventDefault();
  if (needLogin()) return;
  try {
    const d = await api('/api/blog', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });
    toast(d.post.status === 'approved' ? 'Post published'
      : 'Submitted — visible after admin approval');
    e.target.reset(); loadBlog(); loadMyBlog();
  } catch (err) { toast(err.message); }
};
async function loadRecognition() {
  try {
    const d = await api('/api/recognition');
    $('#recognitionList').innerHTML = d.recognition.length
      ? d.recognition.map((r, i) => `<article class="card"><div class="cardhead">
          <span class="rank">#${i + 1}</span>
          <div><b>${esc(r.name)}</b> <span class="meta">${esc(r.bloodGroup || '')} ·
          ${r.donations} donation(s) · ${r.volunteerHours} volunteer hour(s)</span>
          ${badgesHtml(r.badges)}</div></div></article>`).join('')
      : '<p class="empty">No opt-in donors on the wall yet — complete a donation, opt in, and be the first.</p>';
  } catch (e) { toast(e.message); }
}
async function loadMyVolunteerHours() {
  if (!me) return;
  try {
    const d = await api('/api/volunteer-hours');
    me.recognition = d.recognition; renderMyRecognition();
    $('#myVolunteerHours').innerHTML = d.entries.length
      ? '<h3>My volunteer time</h3>' + d.entries.map(v =>
          `<div class="near">${v.hours}h · ${esc(v.activity)}
           <span class="badge ${v.status === 'verified' ? 'approved' : 'pending'}">${esc(v.status)}</span></div>`).join('')
      : '';
  } catch { /* ignore */ }
}
$('#volunteerForm').onsubmit = async e => {
  e.preventDefault();
  if (needLogin()) return;
  const b = Object.fromEntries(new FormData(e.target));
  b.hours = Number(b.hours);
  try {
    await api('/api/volunteer-hours', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    toast('Submitted — badges update after admin verification');
    e.target.reset(); loadMyVolunteerHours();
  } catch (err) { toast(err.message); }
};
$('#contactForm').onsubmit = async e => {
  e.preventDefault();
  try {
    await api('/api/contact', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });
    toast('Message sent — thank you');
    e.target.reset();
  } catch (err) { toast(err.message); }
};

async function loadBlogPost() {
  if (!BLOG_KEY) return;
  try {
    const d = await api('/api/blog/' + encodeURIComponent(BLOG_KEY));
    document.title = d.post.title + ' · Donor Connect';
    $('#blogPostDetail').innerHTML = blogCard(d.post) +
      `<p class="hint disclaimer">Disclaimer: ${esc(DISCLAIMER_SHORT)}</p>`;
  } catch {
    $('#blogPostDetail').innerHTML =
      '<p class="empty">Post not found, or awaiting admin approval.</p>';
  }
}
function loadAll() {
  showPage();
  if (PAGE === 'home') loadLanding();
  if (PAGE === 'requests') loadRequests();
  if (PAGE === 'hospitals') loadHospitals();
  if (PAGE === 'blog') { loadBlog(); loadMyBlog(); }
  if (PAGE === 'blogpost') loadBlogPost();
  if (PAGE === 'recognition') loadRecognition();
  if (PAGE === 'donate') loadMyVolunteerHours();
  if (PAGE === 'admin' && isAdminMe()) loadAdmin();
}
fillGroups($('#reqGroup'), 'Donor group (any)');
fillGroups($('#donorForGroup'), 'For patient group (any)');
fillGroups(document.querySelector('#requestForm [name=bloodGroup]'));
fillGroups(document.querySelector('#donorForm [name=bloodGroup]'));
function setRequestDefaults() {
  const f = $('#requestForm');
  const d = new Date(Date.now() + 24 * 3600e3);
  f.elements.neededBy.value = d.toISOString().slice(0, 16);
  f.elements.unitsNeeded.value = 1;
  f.elements.city.value = 'Hyderabad';
}
setRequestDefaults();
api('/api/hospitals').then(d => {
  $('#hospitalNames').innerHTML = d.hospitals.map(h =>
    `<option value="${esc(h.name)}" data-pincode="${esc(h.pincode)}">`).join('');
  $('#requestForm').elements.hospitalName.addEventListener('change', e => {
    const opt = [...$('#hospitalNames').options]
      .find(o => o.value === e.target.value);
    if (opt) $('#requestForm').elements.pincode.value = opt.dataset.pincode;
  });
}).catch(() => {});
showPage();
loadSharedRequest();
initAuth().then(() => { loadAll(); loadSharedRequest(); });
if (PAGE === 'home') setInterval(loadLanding, 60000);

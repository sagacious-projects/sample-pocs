const voterId = localStorage.voterId ||= crypto.randomUUID();
const voted = JSON.parse(localStorage.voted || '{}');
const $ = (s) => document.querySelector(s);

$('#addOpt').onclick = () => {
  const n = document.querySelectorAll('.opt').length + 1;
  const label = document.createElement('label');
  label.innerHTML = `Option ${n} <input class="opt">`;
  $('#options').appendChild(label);
};

$('#create').onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const body = {
    title: f.get('title'), description: f.get('description'),
    options: [...document.querySelectorAll('.opt')].map(i => i.value),
    
    tags: (f.get('tags') || '').split(','), voterMode: f.get('voterMode'), showStats: !!f.get('showStats'),
  };
  const picker = e.target.querySelector('[data-picker]');
  if (!picker.dataset.value) { $('#createErr').textContent = 'Please select an end date.'; return; }
  body.endsAt = picker.dataset.value;

  const r = await fetch(editingPollId ? `/api/polls/${editingPollId}` : '/api/polls', { method: editingPollId ? 'PUT' : 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) { $('#createErr').textContent = data.error; return; }
  e.target.reset(); $('#createPollCard').hidden = true; toast(editingPollId ? '✅ Poll updated' : '🎉 Poll posted!'); editingPollId = null; load(); };

async function vote(id, option, emailEl, title, edit) {
  const r = await fetch(`/api/polls/${id}/vote`, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ option, voterId, edit: !!edit, identityChoice: emailEl?.identityChoice, voterEmail: emailEl?.voterEmail || null }),
  });
  const data = await r.json();
  if (!r.ok) { alert(data.error); return; }
  voted[id] = option; localStorage.voted = JSON.stringify(voted);
  afterAnswer('poll', title);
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
  else if (window.me) polls = polls.filter(p => p.isOwner || p.participated);
  const searchQ = $('#filterGroup').value.trim().toLowerCase();
  if (searchQ && !sharedId) polls = polls.filter(p => p.title.toLowerCase().includes(searchQ));
  polls.sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt));
  const minePolls = polls.filter(p => p.isOwner), partPolls = polls.filter(p => !p.isOwner);
  $('#polls').innerHTML = sharedId
    ? (polls.length ? '' : '<p class="ownnote">This poll link is no longer available.</p>')
    : `<h3 class="sectionhead">Created by me</h3><div id="myPolls">${minePolls.length ? '' : '<p>No polls yet. Create your first one above.</p>'}</div>
       <h3 class="sectionhead" id="participatedPolls">Participated</h3><div id="partPolls">${partPolls.length ? '' : '<p>Polls you vote in will appear here.</p>'}</div>`;
  for (const p of polls) {
    const div = document.createElement('div');
    div.className = 'poll'; div.dataset.owner = p.isOwner ? '1' : '0';
    const showResults = p.showStats !== false || !p.open || p.isOwner;
    div.innerHTML = `
      <h3></h3>
      <div class="meta"><span class="badge ${p.open ? '' : 'closed'}">${p.open ? timeLeft(p.endsAt) : 'Closed'}</span>
      <span class="versiontag">v${p.version}</span>${p.participated && !p.isOwner ? ' <span class="badge">✓ You voted</span>' : ''} · by ${p.ownerName || 'unknown'}${p.totalVotes === null ? '' : ' · ' + p.totalVotes + ' votes'} · ends ${new Date(p.endsAt).toLocaleString()}</div>
      <p class="desc"></p>
      <div class="sharerow"><input readonly value="${location.origin}/?poll=${p.id}">
        <button type="button" class="ghost copyLink">Copy</button>
        <a class="ghost waShare" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(p.title + ' ' + location.origin + '/?poll=' + p.id)}">WhatsApp</a>
        <button type="button" class="ghost qrBtn">QR</button></div>
      <div class="qrbox" hidden><img alt="QR code" width="180" height="180" src="https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(location.origin + '/?poll=' + p.id)}"></div>
      <div class="identity"></div><div class="opts"></div>
      ${p.isOwner ? '<button type="button" class="ghost editBtn">✏️ Edit</button> · <button type="button" class="ghost dupBtn">Duplicate</button> · ' + (p.open ? '<button type="button" class="ghost closeBtn">Close now</button> · ' : '') : ''}
      ${p.isOwner ? `<a href="/api/polls/${p.id}/export.csv">Export CSV</a>` : ''}`;
    div.querySelector('h3').textContent = p.title;
    div.querySelector('.desc').textContent = p.description;
    const eb = div.querySelector('.editBtn'); if (eb) eb.onclick = () => editPoll(p);
    const qb = div.querySelector('.qrBtn'); if (qb) qb.onclick = () => { div.querySelector('.qrbox').hidden = !div.querySelector('.qrbox').hidden; };
    const db2 = div.querySelector('.dupBtn'); if (db2) db2.onclick = async () => { await fetch(`/api/polls/${p.id}/duplicate`, {method:'POST'}); toast('Duplicated'); load(); };
    const cb = div.querySelector('.closeBtn'); if (cb) cb.onclick = async () => { if (confirm('Close this poll now?')) { await fetch(`/api/polls/${p.id}/close`, {method:'POST'}); toast('Poll closed'); load(); } };
    div.querySelector('.copyLink').onclick = async (e) => {
      await navigator.clipboard.writeText(location.origin + '/?poll=' + p.id);
      toast('🔗 Share link copied');
    };
    const identity = div.querySelector('.identity');
    let emailEl = null;
    if (!p.open) {
      identity.innerHTML = `<p class="closednote">🔒 This poll has closed — it ended on ${new Date(p.endsAt).toLocaleString()}. No more votes can be submitted.</p>`;
    } else if (p.isOwner) {
      identity.innerHTML = '<p class="ownnote">👑 Your poll — share the link.</p>';
    } else if (p.voterMode === 'google' && !window.me) {
      identity.innerHTML = '<p class="ownnote">🔐 Sign in to vote. <button type="button" class="ghost" onclick="location.href=\'/\'">Sign in</button></p>';
    } else if (p.participated || voted[p.id] !== undefined) {
      identity.innerHTML = `<p class="ownnote">✅ You already submitted${p.myVote !== null && p.myVote !== undefined ? ': <b>' + p.options[p.myVote] + '</b>' : ''}.
        <button type="button" class="ghost editRespBtn">✏️ Edit response</button></p>
        <div class="editResp" hidden></div>`;
      identity.querySelector('.editRespBtn').onclick = () => {
        const box = identity.querySelector('.editResp'); box.hidden = false;
        emailEl = identityPicker(box, p.voterMode);
        div.querySelectorAll('.optbtn').forEach(b => b.disabled = false);
        toast('Choose identity, then tap your new answer');
        div.dataset.editing = '1';
      };
    } else {
      emailEl = identityPicker(identity, p.voterMode);
    }
    const opts = div.querySelector('.opts');
    p.options.forEach((o, i) => {
      const pct = p.totalVotes ? Math.round(p.counts[i] / p.totalVotes * 100) : 0;
      const btn = document.createElement('button');
      btn.className = 'optbtn';
      btn.innerHTML = showResults
        ? `<div class="bar" style="width:${pct}%"></div><span><span></span><span>${pct}% (${p.counts[i]})</span></span>`
        : `<span><span></span><span>Vote</span></span>`;
      if (!p.open || p.isOwner || voted[p.id] !== undefined) btn.disabled = true;
      btn.querySelector('span span').textContent = o + (voted[p.id] === i ? ' ✓' : '');
      if (p.voterMode === 'google' && !window.me) btn.disabled = true;
      btn.onclick = () => {
        const idc = typeof emailEl === 'function' ? emailEl() : { identityChoice: 'account' };
        if (!idc) return toast('Please choose how to submit: anonymous, email, or your account');
        if (idc.identityChoice === 'email' && !idc.voterEmail) return toast('Enter your email, or choose anonymous');
        vote(p.id, i, idc, p.title, div.dataset.editing === '1');
      };
      opts.appendChild(btn);
    });
    (sharedId ? $('#polls') : div.dataset.owner === '1' ? $('#myPolls') : $('#partPolls')).appendChild(div);
  }
}
$('#filterGroup').oninput = load;
$('#filterStatus').onchange = load;

// --- Google sign-in gate ---
async function initAuth() {
  const me = await (await fetch('/api/me')).json();
  window.me = me;
  if (me) return showApp(me.name, false);
  const sharedPoll = new URLSearchParams(location.search).get('poll');
  const sharedForm = new URLSearchParams(location.search).get('form');
  if (sharedPoll || sharedForm) return showShared();
  if (false) {
    // Shared link: show it directly; identity handled per poll/form.
    document.querySelector('#landing').hidden = true;
    document.querySelector('#app').hidden = false;
    document.querySelector('#whoami').innerHTML = '<a href="/" style="color:#4f46e5;font-weight:600">Sign in</a>';
    document.querySelector('#logout').hidden = true;
    document.querySelector('.tabs').hidden = true;
    document.querySelectorAll('.viewhead').forEach(el => el.hidden = true);
    document.querySelector('#createPollCard').hidden = true;
    document.querySelector('#createFormCard').hidden = true;
    document.querySelector('.filters').hidden = true;
    const head = document.createElement('div');
    head.className = 'sharedhead';
    head.innerHTML = `<h2>${sharedPoll ? '🗳️ You\'ve been invited to vote' : '📝 You\'ve been invited to fill this form'}</h2>
      <p>Answer below — no account needed unless the creator asked for Google sign-in.</p>`;
    document.querySelector('main').prepend(head);
    if (sharedForm) { switchTab(true); loadForms(); } else load();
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
  const sp = new URLSearchParams(location.search);
  if (sp.get('poll') || sp.get('form')) return showShared();
  const landing = document.querySelector('#landing');
  const app = document.querySelector('#app');
  document.querySelector('#whoami').textContent = 'Hi, ' + name + (window.me?.email ? ' (' + window.me.email + ')' : '');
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
  try {
    localStorage.clear(); sessionStorage.clear();
    if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
    if (navigator.serviceWorker) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  } catch {}
  location.href = '/?fresh=' + Date.now();
};
initAuth();

// --- Forms ---
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function switchTab(forms) {
  $('#pollsView').hidden = forms; $('#formsView').hidden = !forms;
  $('#tabPolls').classList.toggle('active', !forms);
  $('#tabForms').classList.toggle('active', forms);
  if (forms) loadForms();
}
$('#tabPolls').onclick = () => switchTab(false);
$('#tabForms').onclick = () => switchTab(true);

function questionBuilder() {
  const div = document.createElement('div');
  div.className = 'qbuilder';
  div.innerHTML = `
    <label>Question <span class="count"></span>
      <textarea class="qtext" rows="2" maxlength="500" required placeholder="Your question"></textarea></label>
    <label>Answer type
      <select class="qtype">
        <option value="radio">Multiple choice (one answer)</option>
        <option value="checkbox">Checkboxes (multiple answers)</option>
        <option value="short">Short text answer (up to 200 characters)</option>
        <option value="long">Long text answer (up to 1000 characters)</option>
      </select></label>
    <div class="qopts">
      <label>Option 1 <input class="qopt" value="Yes"></label>
      <label>Option 2 <input class="qopt" value="No"></label>
      <button type="button" class="ghost addQOpt">+ Add option (max 10)</button>
    </div>
    <button type="button" class="ghost removeQ">Remove question</button>`;
  const count = div.querySelector('.count');
  div.querySelector('.qtext').oninput = (e) => count.textContent = `(${e.target.value.length}/500)`;
  div.querySelector('.qtype').onchange = (e) =>
    div.querySelector('.qopts').hidden = !['radio','checkbox'].includes(e.target.value);
  div.querySelector('.addQOpt').onclick = () => {
    const opts = div.querySelectorAll('.qopt');
    if (opts.length >= 10) return toast('Maximum 10 options');
    const label = document.createElement('label');
    label.innerHTML = `Option ${opts.length + 1} <input class="qopt">`;
    div.querySelector('.addQOpt').before(label);
  };
  div.querySelector('.removeQ').onclick = () => {
    if (document.querySelectorAll('.qbuilder').length > 1) div.remove();
  };
  return div;
}
$('#formQuestions').appendChild(questionBuilder());
$('#addQuestion').onclick = () => $('#formQuestions').appendChild(questionBuilder());

$('#createForm').onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const questions = [...document.querySelectorAll('.qbuilder')].map(div => ({
    text: div.querySelector('.qtext').value,
    type: div.querySelector('.qtype').value,
    options: [...div.querySelectorAll('.qopt')].map(i => i.value),
  }));
  const r = await fetch(editingFormId ? `/api/forms/${editingFormId}` : '/api/forms', { method: editingFormId ? 'PUT' : 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ title: f.get('title'), description: f.get('description'),
       voterMode: f.get('voterMode'), questionsPerPage: Number(f.get('questionsPerPage')),
      endsAt: (() => { const p = e.target.querySelector('[data-picker]');
        if (!p.dataset.value) { $('#createFormErr').textContent = 'Please select an end date.'; throw new Error('no date'); }
        return p.dataset.value; })(), questions }) });
  const data = await r.json();
  if (!r.ok) { $('#createFormErr').textContent = data.error; return; }
  e.target.reset();
  $('#formQuestions').innerHTML = ''; $('#formQuestions').appendChild(questionBuilder());
  $('#createFormCard').hidden = true; toast(editingFormId ? '✅ Form updated' : '🎉 Form posted!'); editingFormId = null;
  loadForms();
};

const filledForms = JSON.parse(localStorage.filledForms || '{}');
async function loadForms() {
  let forms = await (await fetch('/api/forms')).json();
  const sharedId = new URLSearchParams(location.search).get('form');
  if (sharedId) forms = forms.filter(f => f.id === sharedId);
  else if (window.me) forms = forms.filter(f => f.isOwner || f.participated);
  forms.sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt));
  const mineForms = forms.filter(f => f.isOwner), partForms = forms.filter(f => !f.isOwner);
  $('#forms').innerHTML = sharedId
    ? (forms.length ? '' : '<p class="ownnote">This form link is no longer available.</p>')
    : `<h3 class="sectionhead">Created by me</h3><div id="myForms">${mineForms.length ? '' : '<p>No forms yet. Create your first one above.</p>'}</div>
       <h3 class="sectionhead" id="participatedForms">Participated</h3><div id="partForms">${partForms.length ? '' : '<p>Forms you fill will appear here.</p>'}</div>`;
  for (const f of forms) {
    const div = document.createElement('div');
    div.className = 'poll';
    const done = filledForms[f.id];
    div.innerHTML = `
      <h3>${esc(f.title)}</h3>
      <div class="meta"><span class="badge ${f.open ? '' : 'closed'}">${f.open ? timeLeft(f.endsAt) : 'Closed'}</span>
      <span class="versiontag">v${f.version}</span>${f.participated && !f.isOwner ? ' <span class="badge">✓ You submitted</span>' : ''} · by ${esc(f.ownerName || 'unknown')} · ${f.totalResponses} responses</div>
      <p class="desc">${esc(f.description)}</p>
      <div class="sharerow"><input readonly value="${location.origin}/?form=${f.id}">
      <button type="button" class="ghost copyLink">Copy share link</button></div>
      <div class="identity"></div>
      <div class="formlayout"><div class="progressrail"></div><form class="fillform"></form></div>
      <div class="pagenav"></div>
      ${f.isOwner ? `<button type="button" class="ghost editFormBtn">✏️ Edit</button> ·
        <button type="button" class="ghost dupFormBtn">Duplicate</button> ·
        ${f.open ? '<button type="button" class="ghost closeFormBtn">Close now</button> ·' : ''}
        <a href="/api/forms/${f.id}/export.csv">Export responses CSV</a>
        <div class="responses">${(f.responses || []).map(r => `
          <div class="response"><b>${esc(r.voterName || 'Anonymous')}</b>
          ${r.voterEmail ? esc(r.voterEmail) : ''} ${r.verified ? '✓' : ''}
          ${f.questions.map((q, qi) => `<p class="rqa"><span>${qi+1}. ${esc(q.text)}</span><br>
            ${q.type === 'radio' ? esc(q.options[r.answers[qi]])
              : q.type === 'checkbox' ? esc((r.answers[qi]||[]).map(n => q.options[n]).join(', '))
              : q.type === 'long' ? `<span class="richview">${r.answers[qi] || ''}</span>`
              : esc(r.answers[qi] || '')}</p>`).join('')}
          </div>`).join('') || '<p>No responses yet.</p>'}</div>` : ''}`;
    const efb = div.querySelector('.editFormBtn'); if (efb) efb.onclick = () => editForm(f);
    const qfb = div.querySelector('.qrBtn'); if (qfb) qfb.onclick = () => { div.querySelector('.qrbox').hidden = !div.querySelector('.qrbox').hidden; };
    const dfb = div.querySelector('.dupFormBtn'); if (dfb) dfb.onclick = async () => { await fetch(`/api/forms/${f.id}/duplicate`, {method:'POST'}); toast('Duplicated'); loadForms(); };
    const cfb = div.querySelector('.closeFormBtn'); if (cfb) cfb.onclick = async () => { if (confirm('Close this form now?')) { await fetch(`/api/forms/${f.id}/close`, {method:'POST'}); toast('Form closed'); loadForms(); } };
    div.querySelector('.copyLink').onclick = async () => {
      await navigator.clipboard.writeText(location.origin + '/?form=' + f.id);
      toast('🔗 Share link copied');
    };
    const identity = div.querySelector('.identity');
    let emailEl = null;
    if (!f.open) identity.innerHTML = `<p class="closednote">🔒 This form has closed — it ended on ${new Date(f.endsAt).toLocaleString()}. No more responses can be submitted.</p>`;
    else if (f.isOwner) identity.innerHTML = '<p class="ownnote">👑 Your form — share the link.</p>';
    else if (f.voterMode === 'google' && !window.me)
      identity.innerHTML = '<p class="ownnote">🔐 Sign in to fill this form. <a href="/">Sign in</a></p>';
    else if (f.participated || done) {
      identity.innerHTML = `<p class="ownnote">✅ You already submitted this form.
        <button type="button" class="ghost editRespBtn">✏️ Edit response</button></p>
        <div class="editResp" hidden></div>`;
      identity.querySelector('.editRespBtn').onclick = () => {
        const box = identity.querySelector('.editResp'); box.hidden = false;
        emailEl = identityPicker(box, f.voterMode);
        div.dataset.editing = '1';
        // prefill previous answers
        if (f.myAnswers) f.questions.forEach((q, qi) => {
          const ans = f.myAnswers[qi];
          if (q.type === 'radio') { const el = formEl.querySelector(`input[name=q${qi}][value="${ans}"]`); if (el) el.checked = true; }
          else if (q.type === 'checkbox') (ans || []).forEach(n => { const el = formEl.querySelector(`input[name=q${qi}][value="${n}"]`); if (el) el.checked = true; });
        });
        formEl.querySelectorAll('input,textarea,.rich').forEach(el => { el.disabled = false; el.contentEditable = 'true'; });
        if (!formEl.querySelector('button[type=submit]')) {
          const btn = document.createElement('button'); btn.type = 'submit'; btn.textContent = 'Save updated response';
          formEl.appendChild(btn);
        }
        toast('Update your answers, choose identity, then save');
      };
    }
    else emailEl = identityPicker(identity, f.voterMode);
    const formEl = div.querySelector('.fillform');
    f.questions.forEach((q, qi) => {
      const block = document.createElement('div');
      block.className = 'qblock';
      if (q.type === 'checkbox') {
        const horizontal = q.options.length <= 4 && q.options.every(o => o.length <= 6);
        block.innerHTML = `<p class="qtitle">${qi+1}. ${esc(q.text)} <em class="multi">(choose any)</em></p>
          <div class="radios ${horizontal ? 'horizontal' : 'vertical'}">
          ${q.options.map((o, oi) => `<label class="radioopt">
            <input type="checkbox" name="q${qi}" value="${oi}" ${done ? 'disabled' : ''}>
            <span>${esc(o)}</span>${f.tallies?.[qi] ? ` <em>(${f.tallies[qi][oi]})</em>` : ''}</label>`).join('')}
          </div>`;
      } else if (q.type === 'radio') {
        // Horizontal when <=4 short options (<=6 chars each), else vertical.
        const horizontal = q.options.length <= 4 && q.options.every(o => o.length <= 6);
        block.innerHTML = `<p class="qtitle">${qi+1}. ${esc(q.text)}</p>
          <div class="radios ${horizontal ? 'horizontal' : 'vertical'}">
          ${q.options.map((o, oi) => `<label class="radioopt">
            <input type="radio" name="q${qi}" value="${oi}" ${done ? 'disabled' : ''}>
            <span>${esc(o)}</span>${f.tallies?.[qi] ? ` <em>(${f.tallies[qi][oi]})</em>` : ''}</label>`).join('')}
          </div>`;
      } else if (q.type === 'short') {
        block.innerHTML = `<label>${qi+1}. ${esc(q.text)}
          <input class="answer" maxlength="200" placeholder="Short answer" ${done ? 'disabled' : ''}></label>`;
      } else {
        block.innerHTML = `<p class="qtitle">${qi+1}. ${esc(q.text)}</p>
          <div class="richwrap">
            <div class="toolbar">
              <button type="button" data-cmd="bold"><b>B</b></button>
              <button type="button" data-cmd="italic"><i>I</i></button>
              <button type="button" data-cmd="underline"><u>U</u></button>
              <button type="button" data-cmd="insertUnorderedList">• List</button>
              <button type="button" data-cmd="insertOrderedList">1. List</button>
              <button type="button" data-cmd="link">🔗 Link</button>
            </div>
            <div class="answer rich" contenteditable="${done ? 'false' : 'true'}" data-placeholder="Long answer — formatting supported"></div>
          </div>`;
        const editorEl = block.querySelector('.rich');
        editorEl.addEventListener('paste', (e) => {
          const html = e.clipboardData?.getData('text/html');
          if (!html) return; // plain text paste: browser default
          e.preventDefault();
          document.execCommand('insertHTML', false, html); // keep formatting as pasted
          formEl.dispatchEvent(new Event('input', { bubbles: true }));
        });
        block.querySelectorAll('.toolbar button').forEach(btn => btn.onclick = () => {
          const editor = block.querySelector('.rich');
          editor.focus();
          if (btn.dataset.cmd === 'link') {
            const url = prompt('Link URL (https://…)');
            if (url) document.execCommand('createLink', false, url);
          } else document.execCommand(btn.dataset.cmd, false, null);
          formEl.dispatchEvent(new Event('input', { bubbles: true }));
        });
      }
      formEl.appendChild(block);
    });
    // Multi-page navigation + progress rail
    const perPage = f.questionsPerPage || f.questions.length;
    const pages = Math.ceil(f.questions.length / perPage);
    let page = 0;
    const blocks = [...formEl.querySelectorAll('.qblock')];
    const rail = div.querySelector('.progressrail');
    const nav = div.querySelector('.pagenav');
    const answered = (qi) => {
      const q = f.questions[qi];
      if (q.type === 'radio' || q.type === 'checkbox') return !!formEl.querySelector(`input[name=q${qi}]:checked`);
      const idx = f.questions.slice(0, qi).filter(x => x.type !== 'radio' && x.type !== 'checkbox').length;
      const el = formEl.querySelectorAll('.answer')[idx];
      return !!((el?.value ?? el?.textContent ?? '').trim());
    };
    function renderProgress() {
      const doneCount = f.questions.filter((_, qi) => answered(qi)).length;
      rail.innerHTML = `<div class="railcount">${doneCount}/${f.questions.length} answered</div>` +
        f.questions.map((_, qi) =>
          `<button type="button" class="railseg ${answered(qi) ? 'done' : 'pending'}" data-q="${qi}" title="Question ${qi+1}">${qi+1}</button>`).join('');
      rail.querySelectorAll('.railseg').forEach(el => el.onclick = () => {
        page = Math.floor(Number(el.dataset.q) / perPage); renderPage();
      });
    }
    function renderPage() {
      blocks.forEach((b, qi) => b.hidden = Math.floor(qi / perPage) !== page);
      nav.innerHTML = pages > 1 ? `
        <button type="button" class="ghost" id="prevPage" ${page === 0 ? 'disabled' : ''}>← Previous</button>
        <span>Page ${page + 1} of ${pages}</span>
        <button type="button" class="ghost" id="nextPage" ${page === pages - 1 ? 'disabled' : ''}>Next →</button>` : '';
      const prev = nav.querySelector('#prevPage'), next = nav.querySelector('#nextPage');
      if (prev) prev.onclick = () => { page--; renderPage(); };
      if (next) next.onclick = () => { page++; renderPage(); };
      renderProgress();
      const submitBtn = formEl.querySelector('button[type=submit]');
      if (submitBtn) submitBtn.hidden = page !== pages - 1;
    }
    formEl.addEventListener('input', renderProgress);
    formEl.addEventListener('change', renderProgress);
    renderPage();
    if (!f.isOwner && f.open && !done && !(f.voterMode === 'google' && !window.me)) {
      const btn = document.createElement('button');
      btn.type = 'submit'; btn.textContent = 'Submit response';
      formEl.appendChild(btn);
    }
    if (done) formEl.insertAdjacentHTML('beforeend', '<p class="ownnote">✅ You already submitted this form.</p>');
    formEl.onsubmit = async (e) => {
      e.preventDefault();
      const answers = f.questions.map((q, qi) => q.type === 'radio'
        ? Number(formEl.querySelector(`input[name=q${qi}]:checked`)?.value ?? -1)
        : q.type === 'checkbox'
        ? [...formEl.querySelectorAll(`input[name=q${qi}]:checked`)].map(el => Number(el.value))
        : (() => { const el = formEl.querySelectorAll('.answer')[[...f.questions].slice(0, qi).filter(x => x.type !== 'radio' && x.type !== 'checkbox').length];
          return el?.classList.contains('rich') ? el.innerHTML : (el?.value || ''); })());
      const idc = typeof emailEl === 'function' ? emailEl() : { identityChoice: 'account' };
      if (!idc) return toast('Please choose how to submit: anonymous, email, or your account');
      if (idc.identityChoice === 'email' && !idc.voterEmail) return toast('Enter your email, or choose anonymous');
      const r = await fetch(`/api/forms/${f.id}/respond`, { method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ answers, voterId, edit: div.dataset.editing === '1', identityChoice: idc.identityChoice, voterEmail: idc.voterEmail || null }) });
      const data = await r.json();
      if (!r.ok) return toast('⚠️ ' + data.error);
      filledForms[f.id] = true; localStorage.filledForms = JSON.stringify(filledForms);
      afterAnswer('form', f.title);
      loadForms();
    };
    (sharedId ? $('#forms') : f.isOwner ? $('#myForms') : $('#partForms')).appendChild(div);
  }
}
// Shared form link: show forms view directly.
if (new URLSearchParams(location.search).get('form')) {
  const iv = setInterval(() => {
    if (window.me !== undefined) {
      clearInterval(iv);
      if (!window.me) {
        document.querySelector('#landing').hidden = true;
        document.querySelector('#app').hidden = false;
        document.querySelector('#whoami').innerHTML = '<a href="/" style="color:#c7d2fe">Sign in</a>';
        document.querySelector('#logout').hidden = true;
      }
      document.querySelector('#createFormCard').hidden = true; document.querySelector('#newFormBtn').hidden = !window.me;
      switchTab(true);
    }
  }, 100);
}

// --- Two-month calendar date picker ---
document.querySelectorAll('[data-picker]').forEach(picker => {
  const btn = picker.querySelector('.datebtn');
  const label = btn.querySelector('span');
  const cal = picker.querySelector('.calendar');
  const timeEl = picker.querySelector('.endtime');
  let view = new Date(); view.setDate(1);
  let selected = null;
  const today = new Date(); today.setHours(0,0,0,0);
  const fmt = d => d.toLocaleDateString(undefined, { weekday:'short', day:'numeric', month:'short', year:'numeric' });
  function commit() {
    if (!selected) return;
    const [hh, mm] = (timeEl.value || '23:59').split(':').map(Number);
    const end = new Date(selected); end.setHours(hh, mm, 0, 0);
    picker.dataset.value = end.toISOString();
    label.textContent = fmt(selected) + ', ' + (timeEl.value || '23:59');
  }
  function monthHtml(base) {
    const y = base.getFullYear(), m = base.getMonth();
    const first = new Date(y, m, 1), days = new Date(y, m + 1, 0).getDate();
    let cells = '<div class="cal-head">' + first.toLocaleDateString(undefined,{month:'long',year:'numeric'}) + '</div><div class="cal-grid">';
    cells += ['Su','Mo','Tu','We','Th','Fr','Sa'].map(d => `<span class="cal-dow">${d}</span>`).join('');
    for (let i = 0; i < first.getDay(); i++) cells += '<span></span>';
    for (let d = 1; d <= days; d++) {
      const date = new Date(y, m, d);
      const dis = date < today;
      const sel = selected && date.getTime() === selected.getTime();
      const isToday = date.getTime() === today.getTime();
      cells += `<button type="button" class="cal-day${sel?' sel':''}${isToday?' today':''}" data-date="${y}-${m}-${d}" ${dis?'disabled':''}>${d}</button>`;
    }
    return cells + '</div>';
  }
  function render() {
    const next = new Date(view.getFullYear(), view.getMonth() + 1, 1);
    cal.innerHTML = `<div class="cal-nav">
        <button type="button" class="ghost cal-prev">‹ Prev</button>
        <button type="button" class="ghost cal-next">Next ›</button></div>
      <div class="cal-months"><div>${monthHtml(view)}</div><div>${monthHtml(next)}</div></div>`;
    cal.querySelector('.cal-prev').onclick = () => { view.setMonth(view.getMonth() - 1); render(); };
    cal.querySelector('.cal-next').onclick = () => { view.setMonth(view.getMonth() + 1); render(); };
    cal.querySelectorAll('.cal-day').forEach(el => el.onclick = () => {
      const [y, m, d] = el.dataset.date.split('-').map(Number);
      selected = new Date(y, m, d); commit(); cal.hidden = true;
    });
  }
  btn.onclick = () => { cal.hidden = !cal.hidden; if (!cal.hidden) render(); };
  timeEl.onchange = commit;
  document.addEventListener('click', e => { if (!picker.contains(e.target)) cal.hidden = true; });
});

// Rotating headline word
(() => {
  const el = document.querySelector('#rotator');
  if (!el) return;
  const words = ['anyone', 'residents', 'students', 'your team', 'friends'];
  let i = 0;
  setInterval(() => {
    el.classList.add('swap');
    setTimeout(() => { i = (i + 1) % words.length; el.textContent = words[i]; el.classList.remove('swap'); }, 350);
  }, 2600);
})();

// --- Dashboard: my polls/forms, create-new, edit with confirmation ---
let editingPollId = null, editingFormId = null;
function confirmEdit() {
  return new Promise(resolve => {
    const modal = $('#modal'); modal.hidden = false;
    $('#modalOk').onclick = () => { modal.hidden = true; resolve(true); };
    $('#modalCancel').onclick = () => { modal.hidden = true; resolve(false); };
  });
}
$('#newPollBtn').onclick = () => {
  editingPollId = null;
  $('#create').reset();
  $('#pollFormTitle').textContent = 'Create a poll';
  $('#createPollCard').hidden = false;
  $('#createPollCard').scrollIntoView({ behavior: 'smooth' });
};
$('#newFormBtn').onclick = () => {
  editingFormId = null;
  $('#createForm').reset();
  $('#formQuestions').innerHTML = ''; $('#formQuestions').appendChild(questionBuilder());
  $('#formFormTitle').textContent = 'Create a form';
  $('#createFormCard').hidden = false;
  $('#createFormCard').scrollIntoView({ behavior: 'smooth' });
};
async function editPoll(p) {
  if (!await confirmEdit()) return;
  editingPollId = p.id;
  const form = $('#create');
  form.title.value = p.title; form.description.value = p.description || '';
  const opts = $('#options'); opts.innerHTML = '';
  p.options.forEach((o, i) => {
    const label = document.createElement('label');
    label.innerHTML = `Option ${i+1} <input class="opt">`;
    label.querySelector('input').value = o; opts.appendChild(label);
  });
  form.querySelector(`input[name=voterMode][value=${p.voterMode}]`).checked = true;
  form.showStats.checked = p.showStats !== false;
  $('#pollFormTitle').textContent = `Edit poll (v${p.version} → v${p.version + 1})`;
  $('#createPollCard').hidden = false;
  $('#createPollCard').scrollIntoView({ behavior: 'smooth' });
  toast('Editing — pick a new end date, then Post poll');
}
async function editForm(f) {
  if (!await confirmEdit()) return;
  editingFormId = f.id;
  const form = $('#createForm');
  form.title.value = f.title; form.description.value = f.description || '';
  form.querySelector(`input[name=voterMode][value=${f.voterMode}]`).checked = true;
  form.questionsPerPage.value = String(f.questionsPerPage || 0);
  const wrap = $('#formQuestions'); wrap.innerHTML = '';
  f.questions.forEach(q => {
    const qb = questionBuilder();
    qb.querySelector('.qtext').value = q.text;
    qb.querySelector('.qtype').value = q.type;
    qb.querySelector('.qtype').dispatchEvent(new Event('change'));
    const optsWrap = qb.querySelector('.qopts');
    optsWrap.querySelectorAll('label').forEach(l => l.remove());
    (q.options?.length ? q.options : ['Yes','No']).forEach((o, i) => {
      const label = document.createElement('label');
      label.innerHTML = `Option ${i+1} <input class="qopt">`;
      label.querySelector('input').value = o;
      optsWrap.querySelector('.addQOpt').before(label);
    });
    wrap.appendChild(qb);
  });
  $('#formFormTitle').textContent = `Edit form (v${f.version} → v${f.version + 1})`;
  $('#createFormCard').hidden = false;
  $('#createFormCard').scrollIntoView({ behavior: 'smooth' });
  toast('Editing — pick a new end date, then Post form');
}

// Explicit identity choice for every submission — nothing pre-selected.
function identityPicker(el, mode) {
  const account = window.me
    ? `<label class="radioopt"><input type="radio" name="identity" value="account">
       <span>Use my account (${window.me.email})</span></label>`
    : `<div class="googlehere"><span>or</span><div class="googleBtnHere"></div></div>`;
  el.innerHTML = `<fieldset class="radioset identityset"><legend>Submit as</legend>
    ${mode === 'google' ? account + (window.me ? '' : '<span>Sign in required</span>')
      : `<label class="radioopt"><input type="radio" name="identity" value="anonymous"><span>Anonymous</span></label>
         <label class="radioopt"><input type="radio" name="identity" value="email"><span>With my email</span></label>
         ${account}
         <input type="email" class="identityEmail" placeholder="you@example.com" hidden>`}
  </fieldset>`;
  const gBtn = el.querySelector('.googleBtnHere');
  if (gBtn) renderGoogleButton(gBtn);
  const emailInput = el.querySelector('.identityEmail');
  el.querySelectorAll('input[name=identity]').forEach(r => r.onchange = () => {
    if (emailInput) emailInput.hidden = r.value !== 'email' || !r.checked;
  });
  return () => {
    const choice = el.querySelector('input[name=identity]:checked')?.value;
    if (!choice) return null;
    return { identityChoice: choice,
      voterEmail: choice === 'email' ? (emailInput?.value.trim() || null) : null };
  };
}

// After answering: logged-in -> participated section; anonymous -> confirmation, then home in 10s.
function afterAnswer(kind, title) {
  if (window.me) {
    history.replaceState(null, '', '/');
    document.querySelector('.tabs').hidden = false;
    document.querySelectorAll('.viewhead').forEach(el => el.hidden = false);
    document.querySelector('.sharedhead')?.remove();
    switchTab(kind === 'form');
    (kind === 'form' ? loadForms() : load()).then(() =>
      document.querySelector(kind === 'form' ? '#participatedForms' : '#participatedPolls')
        ?.scrollIntoView({ behavior: 'smooth' }));
    toast('✅ Answer recorded — see Participated below');
    return;
  }
  document.querySelector('main').innerHTML = `
    <div class="confirmbox">
      <div class="confirmicon">✅</div>
      <h2>Answer recorded</h2>
      <p>Your response to <b></b> has been saved. Thank you!</p>
      <p class="small">Taking you home in <span id="countdown">10</span> seconds…</p>
      <button type="button" onclick="location.href='/'">Go home now</button>
    </div>`;
  document.querySelector('.confirmbox b').textContent = title;
  let n = 10;
  const iv = setInterval(() => {
    n--; const el = document.querySelector('#countdown');
    if (el) el.textContent = n;
    if (n <= 0) { clearInterval(iv); location.href = '/'; }
  }, 1000);
}

// Minimal shared-link view (logged in or not): back home + the one poll/form.
function showShared() {
  const sharedPoll = new URLSearchParams(location.search).get('poll');
  const sharedForm = new URLSearchParams(location.search).get('form');
  document.querySelector('#landing').hidden = true;
  document.querySelector('#app').hidden = false;
  document.querySelector('#whoami').innerHTML = window.me
    ? 'Hi, ' + window.me.name : '<a href="/" style="color:#4f46e5;font-weight:600">Sign in</a>';
  document.querySelector('#logout').hidden = !window.me;
  const mt = document.querySelector('#mailtest'); if (mt) mt.hidden = !window.me;
  document.querySelector('.tabs').hidden = true;
  document.querySelectorAll('.viewhead').forEach(el => el.hidden = true);
  document.querySelector('#createPollCard').hidden = true;
  document.querySelector('#createFormCard').hidden = true;
  document.querySelector('.filters').hidden = true;
  if (!document.querySelector('.sharedhead')) {
    const head = document.createElement('div');
    head.className = 'sharedhead';
    head.innerHTML = `<a href="/" class="backhome">← Home</a>
      <h2>${sharedPoll ? "🗳️ You've been invited to vote" : "📝 You've been invited to fill this form"}</h2>
      <p>Answer below — choose how to submit, nothing is pre-selected.</p>`;
    document.querySelector('main').prepend(head);
  }
  if (sharedForm) { switchTab(true); loadForms(); } else { switchTab(false); load(); }
}

// Render a Continue-with-Google button anywhere (e.g. while submitting).
async function renderGoogleButton(el) {
  const { googleClientId } = await (await fetch('/api/config')).json();
  if (!googleClientId) return;
  const render = () => {
    google.accounts.id.initialize({ client_id: googleClientId, callback: async (resp) => {
      const r = await fetch('/api/auth/google', { method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ credential: resp.credential }) });
      const data = await r.json();
      if (!r.ok) return toast(data.error);
      window.me = data;
      toast('Signed in as ' + data.email + ' — now choose "Use my account"');
      showShared();
    }});
    google.accounts.id.renderButton(el, { theme: 'outline', size: 'large', text: 'continue_with', width: 280 });
  };
  if (window.google?.accounts) render();
  else window.addEventListener('load', render);
}
document.querySelector('#mailtest')?.addEventListener('click', async () => {
  const r = await fetch('/api/mailtest', { method: 'POST' });
  const data = await r.json();
  toast(data.sent ? '✅ Test email sent to ' + window.me.email : '❌ Failed: ' + (data.error || 'unknown'));
});

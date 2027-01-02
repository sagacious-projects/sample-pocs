// Donor Connect — zero-dependency Node server.
// Donors register, blood requests are admin-approved before donors see
// them, contacts stay private until a donor volunteers, and fulfilment
// (donor pledges + donor-connect contributions vs units needed) is tracked
// in stages. JSON API is designed to be reused by future iOS/Android apps.
//
// Storage: Neon Postgres free via HTTP SQL API when DATABASE_URL is set,
// whole state as one JSONB row in app_state_donorconnect (gateway pattern);
// JSON file locally. Logical tables use the dc_ prefix (dc_users,
// dc_donors, dc_requests, dc_responses, dc_hospitals, dc_admin_requests,
// dc_audit) — see
// README for the migration path to real tables / a separate schema.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const obs = require('../../shared/observability').createObservability('donor-connect', { version: 'v0.10' });

const PORT = process.env.PORT || 3000;
const DATABASE_URL = process.env.DATABASE_URL || '';
const STATE_TABLE = /^[a-z_][a-z0-9_]*$/.test(process.env.DONOR_STATE_TABLE || '')
  ? process.env.DONOR_STATE_TABLE : 'app_state_donorconnect';
const DATA_FILE = path.join(__dirname, 'data', 'donorconnect.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const SUPER_ADMIN_EMAIL = 'nithin.krishna.t@gmail.com';
const AUDIT_MAX = 500;
const LETTER_MAX_BYTES = 2 * 1024 * 1024; // decoded hospital-letter photo cap
const CONTACT_EMAIL = 'sagacious.projects@gmail.com';
const DISCLAIMER = 'Donor Connect only connects people. Blood donation is ' +
  'voluntary and unpaid - never pay money to a donor, requester or agent, ' +
  'and beware scams. Verify the patient and the hospital letter before ' +
  'donating. All medical decisions (eligibility, screening, transfusion) ' +
  'are made by the hospital / blood bank, not this platform. In an ' +
  'emergency, contact the hospital / blood bank directly.';
const DISCLAIMER_SHORT = 'Voluntary unpaid donation only - never pay money, ' +
  'beware scams, verify the patient/hospital letter. Medical decisions ' +
  'are by the hospital. Donor Connect only connects people.';
const BLOG_CATEGORIES = ['guide', 'experience', 'thank-you', 'announcement'];
const SEED_BLOG_POSTS = [
  ['How donating blood works, step by step', 'guide',
   'Register as a donor with your blood group and pincode - your phone stays private.\n\nWhen an admin-approved request near you matches your blood group, you can volunteer. Only then are contact details shared between you and the requester for that request.\n\nAt the hospital or blood bank: carry a photo ID, confirm the patient name and hospital letter, answer the screening questions honestly, and let the medical team decide eligibility. Donation itself usually takes about 10 minutes; the full visit is often under an hour.\n\nAfter donating, mark the response as donated in Donor Connect so the request fulfilment updates and you earn recognition badges.'],
  ['How to request blood on Donor Connect', 'guide',
   'Create a request with blood group, units needed, hospital, pincode, needed-by time and your phone (kept private). A clear photo of the hospital blood-requirement letter is required.\n\nAn admin verifies the letter and approves the request before donors see it. You get a shareable link immediately - share it on WhatsApp so compatible donors can register and volunteer.\n\nMultiple donors and blood-bank units can fulfil one request. Confirm responders, mark donations, and record blood-bank units so everyone sees how many units remain.\n\nNever pay anyone for blood. If someone asks for money, stop and report it to the hospital and the Donor Connect admin.'],
  ['Donor health and eligibility basics', 'guide',
   'General information only - the hospital / blood bank makes the final eligibility decision after screening.\n\nDonors are commonly asked to be adults in good health, meet the centre weight and haemoglobin criteria, and wait the required gap since the last donation (often around three months for whole blood in India). Tell the screening team about medicines, recent illness, fever, surgery, tattoos/piercing, pregnancy or breastfeeding, and any chronic condition.\n\nEat normally and hydrate before donating, avoid alcohol before and after, and do not donate if you feel unwell. When in doubt, ask the blood bank - deferring is safe and responsible.'],
  ['After donating: care for yourself', 'guide',
   'Rest for a few minutes at the centre and have the refreshment offered. Keep the bandage on for a few hours and avoid heavy lifting with that arm for the rest of the day.\n\nDrink extra fluids, eat iron-rich food, and avoid alcohol and strenuous exercise for about 24 hours. Mild tiredness or a small bruise can happen; if you feel dizzy, lie down and raise your legs.\n\nContact the blood bank or a doctor if bleeding does not stop, pain/swelling worsens, or you feel unwell. Update your last-donation date in Donor Connect and rest until you are eligible again.'],
  ['Stay safe: avoid blood-donation scams', 'guide',
   'Blood donation in India is voluntary and unpaid. Never pay a donor, requester, agent or "arranger", and never accept payment for donating.\n\nBefore donating, verify the patient exists: check the hospital letter, patient name/ID, blood group and units with the hospital or blood bank directly. Be suspicious of urgency pressure, requests to transfer money for transport/processing to a personal account, or anyone refusing hospital verification.\n\nKeep communication on the request, share only the contact details needed, and meet at the hospital/blood bank. Report suspected scams to the hospital, local police/cybercrime helpline, and the Donor Connect admin.'],
];

const BLOOD_GROUPS = ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'];
// Recipient group -> donor groups that can give to them (RBC compatibility).
const COMPATIBLE_DONORS = {
  'O-': ['O-'],
  'O+': ['O-', 'O+'],
  'A-': ['O-', 'A-'],
  'A+': ['O-', 'O+', 'A-', 'A+'],
  'B-': ['O-', 'B-'],
  'B+': ['O-', 'O+', 'B-', 'B+'],
  'AB-': ['O-', 'A-', 'B-', 'AB-'],
  'AB+': BLOOD_GROUPS,
};
const canDonate = (donorGroup, recipientGroup) =>
  (COMPATIBLE_DONORS[recipientGroup] || []).includes(donorGroup);

// Approximate map coordinates (for landing map only; verify before travel).
const HYDERABAD_CENTER = { lat: 17.3850, lng: 78.4867 };
const PINCODE_CENTROIDS = {
  '500001': [17.3850, 78.4800], '500003': [17.4390, 78.4980],
  '500004': [17.4010, 78.4620], '500008': [17.4030, 78.4110],
  '500012': [17.3710, 78.4780], '500019': [17.4690, 78.3110],
  '500027': [17.3900, 78.4990], '500028': [17.3950, 78.4330],
  '500029': [17.3980, 78.4910], '500032': [17.4400, 78.3600],
  '500033': [17.4270, 78.4120], '500034': [17.4150, 78.4410],
  '500038': [17.4410, 78.4440], '500044': [17.4030, 78.5120],
  '500045': [17.4330, 78.4480], '500049': [17.3670, 78.4410],
  '500055': [17.4650, 78.4280], '500062': [17.3580, 78.5250],
  '500072': [17.4840, 78.4130], '500074': [17.3480, 78.5510],
  '500075': [17.3910, 78.3360], '500081': [17.4490, 78.3810],
  '500082': [17.4260, 78.4530], '500084': [17.4640, 78.3480],
  '500090': [17.3880, 78.3980], '500091': [17.4750, 78.3750],
};
function coordsForPincode(pincode) {
  const c = PINCODE_CENTROIDS[String(pincode || '')];
  return c ? { lat: c[0], lng: c[1], locationApprox: true }
    : { ...HYDERABAD_CENTER, locationApprox: true };
}
const validLat = v => Number.isFinite(Number(v)) && Math.abs(Number(v)) <= 90;
const validLng = v => Number.isFinite(Number(v)) && Math.abs(Number(v)) <= 180;

// Seed hospitals (lat/lng approximate) / blood banks (Hyderabad). Admin can CRUD + CSV-import
// more; verify phone numbers before relying on them.
const SEED_HOSPITALS = [
  ['Apollo Hospitals Jubilee Hills', 'hospital', '500033', 'Hyderabad', 17.4156, 78.4125],
  ['CARE Hospitals Banjara Hills', 'hospital', '500034', 'Hyderabad', 17.4126, 78.4347],
  ['Yashoda Hospitals Somajiguda', 'hospital', '500082', 'Hyderabad', 17.426, 78.456],
  ['Yashoda Hospitals Secunderabad', 'hospital', '500003', 'Hyderabad', 17.439, 78.498],
  ['KIMS Hospitals Secunderabad', 'hospital', '500003', 'Hyderabad', 17.434, 78.498],
  ['AIG Hospitals Gachibowli', 'hospital', '500032', 'Hyderabad', 17.443, 78.377],
  ['Continental Hospitals Gachibowli', 'hospital', '500032', 'Hyderabad', 17.417, 78.343],
  ['Citizens Specialty Hospital Nallagandla', 'hospital', '500019', 'Hyderabad', 17.469, 78.311],
  ['Rainbow Children\'s Hospital Banjara Hills', 'hospital', '500034', 'Hyderabad', 17.415, 78.441],
  ['Fernandez Hospital Bogulkunta', 'hospital', '500001', 'Hyderabad', 17.387, 78.479],
  ['Osmania General Hospital', 'hospital', '500012', 'Hyderabad', 17.371, 78.478],
  ['Gandhi Hospital Secunderabad', 'hospital', '500003', 'Hyderabad', 17.428, 78.502],
  ['NIMS Punjagutta', 'hospital', '500082', 'Hyderabad', 17.423, 78.452],
  ['MNJ Institute of Oncology Red Hills', 'hospital', '500004', 'Hyderabad', 17.397, 78.462],
  ['Star Hospitals Banjara Hills', 'hospital', '500034', 'Hyderabad', 17.415, 78.437],
  ['Sunshine Hospitals Secunderabad', 'hospital', '500003', 'Hyderabad', 17.443, 78.485],
  ['Medicover Hospitals HITEC City', 'hospital', '500081', 'Hyderabad', 17.449, 78.381],
  ['Prathima Hospitals Kachiguda', 'hospital', '500027', 'Hyderabad', 17.39, 78.499],
  ['Kamineni Hospitals LB Nagar', 'hospital', '500074', 'Hyderabad', 17.348, 78.551],
  ['Global Hospitals Lakdikapul', 'hospital', '500004', 'Hyderabad', 17.404, 78.466],
  ['Indian Red Cross Blood Bank Vidyanagar', 'blood_bank', '500044', 'Hyderabad', 17.403, 78.512],
  ['Chiranjeevi Charitable Trust Blood Bank Jubilee Hills', 'blood_bank', '500033', 'Hyderabad', 17.431, 78.407],
  ['NTR Memorial Trust Blood Bank Banjara Hills', 'blood_bank', '500034', 'Hyderabad', 17.419, 78.448],
  ['Rotary Blood Bank', 'blood_bank', '500001', 'Hyderabad', 17.387, 78.48],
  ['Thalassemia & Sickle Cell Society Blood Bank', 'blood_bank', '500001', 'Hyderabad', 17.37, 78.47],
  ['Institute of Preventive Medicine Blood Bank Narayanaguda', 'blood_bank', '500029', 'Hyderabad', 17.398, 78.491],
  ['Deccan Blood Bank', 'blood_bank', '500001', 'Hyderabad', 17.392, 78.475],
  ['Sai Blood Bank', 'blood_bank', '500001', 'Hyderabad', 17.385, 78.485],
  ['Apollo Blood Bank Jubilee Hills', 'blood_bank', '500033', 'Hyderabad', 17.4156, 78.4125],
  ['Yashoda Blood Bank Somajiguda', 'blood_bank', '500082', 'Hyderabad', 17.426, 78.456],
];

function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return {}; }
}
let db = load();
function ensureShape() {
  db.users ||= [];      // dc_users [{id,sub,name,email,role,createdAt}]
  db.sessions ||= {};   // token -> userId
  db.donors ||= [];     // dc_donors [{id,userId,name,bloodGroup,pincode,city,phone,lastDonationDate,available,consent,createdAt,updatedAt}]
  db.requests ||= [];   // dc_requests [{id,requesterId,patientName,bloodGroup,unitsNeeded,hospitalName,pincode,city,neededBy,contactPhone,notes,hospitalLetter:{dataUrl,mimeType,sizeBytes,uploadedAt}|null,shareLetter,status,contributions[],createdAt,updatedAt}]
  db.responses ||= [];  // dc_responses [{id,requestId,donorId,userId,unitsPledged,unitsDonated,stage,createdAt,updatedAt}]
  db.hospitals ||= [];  // dc_hospitals [{id,name,type,pincode,city,phone,createdAt}]
  db.adminRequests ||= []; // dc_admin_requests [{id,userId,reason,area,pincode,status:pending|approved|rejected|revoked,createdAt,updatedAt,decidedBy,decidedAt}]
  db.audit ||= [];      // dc_audit [{t,actor,action,detail}] — never phones
  db.blogPosts ||= [];  // dc_blog_posts [{id,authorId,authorName,authorRole,title,category,body,status:pending|approved|rejected,seeded,featured,createdAt,updatedAt,decidedBy,decidedAt}]
  db.volunteerHours ||= []; // dc_volunteer_hours [{id,userId,hours,activity,date,status:pending|verified|rejected,source:self|admin,createdAt,decidedBy,decidedAt}]
  db.contactMessages ||= []; // dc_contact_messages [{id,name,email,message,createdAt}]
  for (const d of db.donors)
    if (d.recognitionOptIn === undefined) d.recognitionOptIn = false;
  for (const post of db.blogPosts) {
    post.tags ||= [];
    if (post.featured === undefined) {
      const author = db.users.find(u => u.id === post.authorId);
      const authorIsAdmin = !!post.seeded || post.authorRole === 'admin' ||
        post.authorRole === 'super' ||
        (author && (String(author.email || '').toLowerCase() === SUPER_ADMIN_EMAIL ||
          db.adminRequests.some(r => r.userId === author.id && r.status === 'approved')));
      post.featured = authorIsAdmin && post.status === 'approved';
    }
  }
  if (!db.blogPosts.some(x => x.seeded)) {
    const now = new Date().toISOString();
    const seedTags = {
      'How donating blood works, step by step': ['donating', 'process', 'volunteer'],
      'How to request blood on Donor Connect': ['requesting', 'hospital letter', 'whatsapp', 'share'],
      'Donor health and eligibility basics': ['health', 'eligibility', 'screening'],
      'After donating: care for yourself': ['aftercare', 'recovery', 'health'],
      'Stay safe: avoid blood-donation scams': ['scam', 'safety', 'fraud', 'never pay'],
    };
    for (const [title, category, body] of SEED_BLOG_POSTS)
      db.blogPosts.push({ id: 'seed-' + title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60),
        authorId: null, authorName: 'Donor Connect team', title, category,
        tags: seedTags[title] || [], body, status: 'approved', seeded: true, featured: true,
        createdAt: now, updatedAt: now, decidedBy: null, decidedAt: now });
  }
  if (!db.hospitals.length)
    db.hospitals = SEED_HOSPITALS.map(([name, type, pincode, city, lat, lng]) => ({
      id: crypto.randomUUID(), name, type, pincode, city, phone: '',
      lat, lng, locationApprox: true,
      seeded: true, createdAt: new Date().toISOString(),
    }));
  // Grandfather requests created before hospital letters were required.
  for (const r of db.requests) {
    if (r.hospitalLetter === undefined) r.hospitalLetter = null;
    if (r.shareLetter === undefined) r.shareLetter = false;
  }
  // Backfill coordinates for entries stored before lat/lng existed.
  const seedCoords = Object.fromEntries(SEED_HOSPITALS.map(
    ([name, , , , lat, lng]) => [name.toLowerCase(), { lat, lng }]));
  for (const h of db.hospitals) {
    if (validLat(h.lat) && validLng(h.lng)) { h.lat = Number(h.lat); h.lng = Number(h.lng); continue; }
    const c = seedCoords[String(h.name || '').toLowerCase()] || coordsForPincode(h.pincode);
    h.lat = c.lat; h.lng = c.lng; h.locationApprox = true;
  }
}
ensureShape();

function audit(actor, action, detail) {
  db.audit.push({ t: new Date().toISOString(),
    actor: actor ? actor.email : 'system', action, detail: String(detail || '') });
  if (db.audit.length > AUDIT_MAX) db.audit = db.audit.slice(-AUDIT_MAX);
  console.log(`[donor-connect] ${action}: ${detail}`);
}

async function neonQuery(query, params = []) {
  const host = new URL(DATABASE_URL).host;
  const r = await fetch(`https://${host}/sql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': DATABASE_URL },
    body: JSON.stringify({ query, params }),
  });
  if (!r.ok) throw new Error('Neon query failed ' + r.status + ' ' + await r.text());
  return r.json();
}
let saveTimer = null;
function save() {
  if (DATABASE_URL) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      neonQuery(`INSERT INTO ${STATE_TABLE} (id, data) VALUES (1, $1::jsonb) ` +
        'ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data', [JSON.stringify(db)])
        .catch(e => console.error('DB save failed:', e.message));
    }, 150);
    return;
  }
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(db));
}
async function initDb() {
  if (!DATABASE_URL) {
    console.log('Storage: local JSON file,', db.hospitals.length, 'hospitals');
    return;
  }
  await neonQuery(`CREATE TABLE IF NOT EXISTS ${STATE_TABLE} (id int PRIMARY KEY, data jsonb NOT NULL)`);
  const res = await neonQuery(`SELECT data FROM ${STATE_TABLE} WHERE id = 1`);
  const row = res.rows?.[0];
  if (row?.data) { db = row.data; ensureShape(); }
  console.log('Storage: Neon Postgres,', db.hospitals.length, 'hospitals,',
    db.donors.length, 'donors,', db.requests.length, 'requests loaded');
}

// ---- Auth ----
// Roles: 'super' (owner email, manages community admins), 'admin'
// (approved community admin — all admin powers except managing admins),
// 'user'. Role is resolved fresh on every request, so approval/revoke
// takes effect immediately without re-login.
const isSuperEmail = email =>
  String(email || '').toLowerCase() === SUPER_ADMIN_EMAIL;
const approvedAdminRequest = userId => db.adminRequests.find(r =>
  r.userId === userId && r.status === 'approved') || null;
function roleForUser(u) {
  if (!u) return 'user';
  if (isSuperEmail(u.email)) return 'super';
  return approvedAdminRequest(u.id) ? 'admin' : 'user';
}
const publicUser = u => u && ({ id: u.id, name: u.name, email: u.email,
  role: roleForUser(u) });
function sessionUser(req) {
  const m = (req.headers.cookie || '').match(/donor_session=([a-f0-9]+)/);
  if (!m) return null;
  const user = db.users.find(u => u.id === db.sessions[m[1]]) || null;
  if (user) user.role = roleForUser(user);
  return user;
}
async function verifyGoogleToken(credential) {
  try {
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' +
      encodeURIComponent(credential));
    if (!r.ok) return null;
    const info = await r.json();
    if (GOOGLE_CLIENT_ID && info.aud !== GOOGLE_CLIENT_ID) return null;
    if (!info.sub || !info.email) return null;
    return { sub: info.sub, name: info.name || info.email, email: info.email };
  } catch { return null; }
}

// ---- Validation / helpers ----
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
function validPincode(p) { return /^[1-9][0-9]{5}$/.test(String(p || '')); }
function validPhone(p) { return /^[+\d][\d\s-]{7,14}$/.test(String(p || '').trim()); }
// Hospital letter photo: required on new requests. Accepts a data URL
// string (hospitalLetterPhoto) or {dataUrl} (hospitalLetter). The client
// resizes/compresses to JPEG ~1200px; server re-validates type, magic
// bytes and decoded size so a renamed non-image cannot slip through.
function parseHospitalLetter(b) {
  const raw = typeof b.hospitalLetterPhoto === 'string' ? b.hospitalLetterPhoto
    : (b.hospitalLetter && typeof b.hospitalLetter.dataUrl === 'string'
      ? b.hospitalLetter.dataUrl : '');
  if (!raw) return { error: 'Hospital letter photo is required' };
  const m = raw.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) return { error: 'Hospital letter must be a JPEG, PNG or WebP image' };
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch { buf = null; }
  if (!buf || !buf.length)
    return { error: 'Hospital letter photo could not be read' };
  if (buf.length > LETTER_MAX_BYTES)
    return { error: 'Hospital letter photo must be 2 MB or smaller' };
  const magicOk =
    (m[1] === 'jpeg' && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ||
    (m[1] === 'png' && buf.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ||
    (m[1] === 'webp' && buf.subarray(0, 4).toString() === 'RIFF' &&
      buf.subarray(8, 12).toString() === 'WEBP');
  if (!magicOk) return { error: 'Hospital letter file is not a valid image' };
  return { letter: { dataUrl: `data:image/${m[1]};base64,${buf.toString('base64')}`,
    mimeType: `image/${m[1]}`, sizeBytes: buf.length,
    uploadedAt: new Date().toISOString() } };
}
function pincodeScore(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (a.slice(0, 3) === b.slice(0, 3)) return 60;
  if (a.slice(0, 2) === b.slice(0, 2)) return 30;
  if (a[0] === b[0]) return 10;
  return 0;
}
const mapsLink = q => 'https://www.openstreetmap.org/search?query=' +
  encodeURIComponent(q);
const donorOf = userId => db.donors.find(d => d.userId === userId) || null;
const isSuper = u => u && u.role === 'super';
const isAdmin = u => u && (u.role === 'admin' || u.role === 'super');
// One active (pending or approved) admin request per user; rejected /
// revoked users may apply again.
const activeAdminRequest = userId => db.adminRequests.find(r =>
  r.userId === userId && ['pending', 'approved'].includes(r.status)) || null;
// ---- Recognition: badges from completed donations + verified hours ----
function donationCountFor(userId) {
  return db.responses.filter(r => r.userId === userId &&
    ['donated', 'completed'].includes(r.stage)).length;
}
function verifiedHoursFor(userId) {
  return db.volunteerHours.filter(v => v.userId === userId && v.status === 'verified')
    .reduce((s, v) => s + (Number(v.hours) || 0), 0);
}
function badgesFor(userId) {
  const donations = donationCountFor(userId);
  const hours = verifiedHoursFor(userId);
  const u = db.users.find(x => x.id === userId);
  const badges = [];
  if (donations >= 1) badges.push({ id: 'first-donation', icon: '🩸', label: 'First donation' });
  if (donations >= 3) badges.push({ id: 'donations-3', icon: '🥉', label: '3 donations' });
  if (donations >= 5) badges.push({ id: 'donations-5', icon: '🥈', label: '5 donations' });
  if (donations >= 10) badges.push({ id: 'donations-10', icon: '🥇', label: '10 donations' });
  if (hours >= 5) badges.push({ id: 'volunteer-5h', icon: '🤝', label: '5 volunteer hours' });
  if (hours >= 25) badges.push({ id: 'volunteer-25h', icon: '🌟', label: '25 volunteer hours' });
  if (u && roleForUser(u) !== 'user')
    badges.push({ id: 'community-admin', icon: '🛡️',
      label: roleForUser(u) === 'super' ? 'Super admin' : 'Community admin' });
  return { donations, volunteerHours: Math.round(hours * 10) / 10, badges };
}
const cleanTags = v => [...new Set((Array.isArray(v) ? v : String(v || '').split(','))
  .map(x => str(x, 40).toLowerCase()).filter(Boolean))].slice(0, 8);
function blogMatches(post, q) {
  if (!q) return true;
  const hay = [post.title, post.body, post.category, post.authorName,
    ...(post.tags || [])].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean)
    .every(word => hay.includes(word));
}
const sortBlogPosts = rows => rows.sort((a, b) =>
  (b.featured ? 1 : 0) - (a.featured ? 1 : 0) ||
  String(b.createdAt).localeCompare(String(a.createdAt)));
const blogSlug = post => post.seeded ? post.id.replace(/^seed-/, '')
  : post.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '').slice(0, 60) + '-' + post.id.slice(0, 8);
function publicBlogPost(post, viewer) {
  return { id: post.id, slug: blogSlug(post), title: post.title, category: post.category,
    tags: post.tags || [], featured: !!post.featured,
    body: post.body, authorName: post.authorName, seeded: !!post.seeded,
    status: post.status, isMine: !!(viewer && post.authorId === viewer.id),
    createdAt: post.createdAt, updatedAt: post.updatedAt };
}
const publicVolunteerHours = v => ({ id: v.id, userId: v.userId,
  name: (db.users.find(u => u.id === v.userId) || {}).name || null,
  hours: v.hours, activity: v.activity, date: v.date, status: v.status,
  source: v.source, createdAt: v.createdAt, decidedBy: v.decidedBy || null });
const latestAdminRequest = userId => [...db.adminRequests]
  .filter(r => r.userId === userId)
  .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] || null;
function publicAdminRequest(r) {
  if (!r) return null;
  const u = db.users.find(x => x.id === r.userId);
  const d = donorOf(r.userId);
  return { id: r.id, userId: r.userId,
    name: u ? u.name : null, email: u ? u.email : null,
    donorBloodGroup: d ? d.bloodGroup : null,
    donorPincode: d ? d.pincode : null,
    reason: r.reason, area: r.area, pincode: r.pincode,
    status: r.status, createdAt: r.createdAt, updatedAt: r.updatedAt,
    decidedBy: r.decidedBy || null, decidedAt: r.decidedAt || null };
}

// Privacy: donor phone only to self, admin, or a requester whose request
// this donor has volunteered for. Request contact only to requester,
// admin, or a donor who has responded to that request.
function publicDonor(d, viewer) {
  const mine = viewer && d.userId === viewer.id;
  const volunteeredToViewer = viewer && db.responses.some(r =>
    r.donorId === d.id && r.stage !== 'withdrawn' &&
    db.requests.some(q => q.id === r.requestId && q.requesterId === viewer.id));
  const showPhone = mine || isAdmin(viewer) || volunteeredToViewer;
  return { id: d.id, name: d.name, bloodGroup: d.bloodGroup,
    pincode: d.pincode, city: d.city, available: d.available,
    lastDonationDate: d.lastDonationDate || null,
    phone: showPhone ? d.phone : null, phoneHidden: !showPhone,
    isMe: !!mine, createdAt: d.createdAt,
    recognitionOptIn: !!d.recognitionOptIn, ...badgesFor(d.userId) };
}
function fulfilment(req) {
  const resps = db.responses.filter(r => r.requestId === req.id);
  const unitsPledged = resps.filter(r => ['responded', 'confirmed'].includes(r.stage))
    .reduce((s, r) => s + (r.unitsPledged || 0), 0);
  const unitsDonated = resps.filter(r => ['donated', 'completed'].includes(r.stage))
    .reduce((s, r) => s + (r.unitsDonated || r.unitsPledged || 0), 0);
  const unitsFromBloodBanks = (req.contributions || [])
    .reduce((s, c) => s + (c.units || 0), 0);
  const unitsFulfilled = unitsDonated + unitsFromBloodBanks;
  return { unitsNeeded: req.unitsNeeded, unitsPledged, unitsDonated,
    unitsFromBloodBanks, unitsFulfilled,
    unitsRemaining: Math.max(0, req.unitsNeeded - unitsFulfilled),
    responders: resps.filter(r => r.stage !== 'withdrawn').length };
}
function maybeFulfil(req, actor) {
  if (req.status === 'open' && fulfilment(req).unitsFulfilled >= req.unitsNeeded) {
    req.status = 'fulfilled'; req.updatedAt = new Date().toISOString();
    audit(actor, 'request.fulfilled', `${req.id} ${req.bloodGroup} ${req.unitsNeeded} units`);
  }
}
function publicResponse(r, viewer, req) {
  const donor = db.donors.find(d => d.id === r.donorId);
  const canSeePhone = viewer && (isAdmin(viewer) || r.userId === viewer.id ||
    (req && req.requesterId === viewer.id));
  return { id: r.id, requestId: r.requestId, donorId: r.donorId,
    donorName: donor ? donor.name : 'Donor',
    donorBloodGroup: donor ? donor.bloodGroup : null,
    donorPincode: donor ? donor.pincode : null,
    donorPhone: canSeePhone && donor ? donor.phone : null,
    unitsPledged: r.unitsPledged, unitsDonated: r.unitsDonated || 0,
    stage: r.stage, isMe: !!(viewer && r.userId === viewer.id),
    createdAt: r.createdAt, updatedAt: r.updatedAt };
}
function publicRequest(req, viewer) {
  const mine = viewer && req.requesterId === viewer.id;
  const iResponded = viewer && db.responses.some(r =>
    r.requestId === req.id && r.userId === viewer.id && r.stage !== 'withdrawn');
  const showContact = mine || isAdmin(viewer) || iResponded;
  const requester = db.users.find(u => u.id === req.requesterId);
  return { id: req.id, patientName: req.patientName || null,
    bloodGroup: req.bloodGroup, unitsNeeded: req.unitsNeeded,
    hospitalName: req.hospitalName, pincode: req.pincode, city: req.city,
    neededBy: req.neededBy, notes: req.notes || '',
    status: req.status, isMine: !!mine,
    requesterName: requester ? requester.name : null,
    contactPhone: showContact ? req.contactPhone : null,
    contactHidden: !showContact,
    compatibleDonorGroups: COMPATIBLE_DONORS[req.bloodGroup],
    // Letter photo itself is only served by GET /requests/:id/letter to
    // creator/admin (or anyone if admin set shareLetter on an approved
    // request); list/share payloads carry metadata + verified badge only.
    hasHospitalLetter: !!(req.hospitalLetter && req.hospitalLetter.dataUrl),
    shareLetter: !!req.shareLetter,
    hospitalLetterVerified: !!(req.hospitalLetter && req.hospitalLetter.dataUrl) &&
      ['open', 'fulfilled'].includes(req.status),
    hospitalLetterStatus: !(req.hospitalLetter && req.hospitalLetter.dataUrl)
      ? 'none'
      : (['open', 'fulfilled'].includes(req.status) ? 'verified' : 'pending_verification'),
    fulfilment: fulfilment(req),
    contributions: req.contributions || [],
    responses: db.responses.filter(r => r.requestId === req.id)
      .map(r => publicResponse(r, viewer, req)),
    mapsUrl: mapsLink(`${req.hospitalName} ${req.pincode} ${req.city}`),
    createdAt: req.createdAt, updatedAt: req.updatedAt };
}
// Share-link view: approved requests are public via /?request=<id>, but
// patient name, notes, responder identities and all phones stay private
// unless the viewer is requester/admin/a responder (publicRequest rules).
function shareRequest(req, viewer, basePath = '') {
  const full = publicRequest(req, viewer);
  const privileged = viewer && (full.isMine || isAdmin(viewer) ||
    full.contactPhone !== null);
  if (!privileged) {
    full.patientName = null;
    full.notes = '';
    full.responses = [];
    full.contributions = (full.contributions || [])
      .map(c => ({ units: c.units, sourceName: c.sourceName, at: c.at }));
  }
  full.sharePath = `${basePath}/?request=${req.id}`;
  full.shareText = `Urgent: ${req.bloodGroup} blood needed - ` +
    `${req.unitsNeeded} unit(s) at ${req.hospitalName}, ${req.pincode}` +
    `${req.city ? ', ' + req.city : ''}. Can you donate? ` +
    `Disclaimer: ${DISCLAIMER_SHORT}`;
  return full;
}
const publicHospital = h => ({ ...h,
  lat: validLat(h.lat) ? Number(h.lat) : coordsForPincode(h.pincode).lat,
  lng: validLng(h.lng) ? Number(h.lng) : coordsForPincode(h.pincode).lng,
  locationApprox: h.locationApprox !== false,
  mapsUrl: mapsLink(`${h.name} ${h.pincode} ${h.city}`) });

// Public live stats for the landing page. Counts + approved open requests
// only: no patient names, no phones, nothing pending approval.
function publicStats() {
  const open = db.requests.filter(r => r.status === 'open');
  const byGroup = Object.fromEntries(BLOOD_GROUPS.map(g =>
    [g, { requests: 0, unitsNeeded: 0, unitsRemaining: 0 }]));
  const byPincode = {}, byArea = {};
  for (const r of open) {
    const f = fulfilment(r);
    byGroup[r.bloodGroup].requests++;
    byGroup[r.bloodGroup].unitsNeeded += r.unitsNeeded;
    byGroup[r.bloodGroup].unitsRemaining += f.unitsRemaining;
    for (const [obj, key] of [[byPincode, r.pincode], [byArea, String(r.pincode).slice(0, 3) + 'xxx']]) {
      obj[key] ||= { requests: 0, unitsNeeded: 0, unitsRemaining: 0 };
      obj[key].requests++; obj[key].unitsNeeded += r.unitsNeeded;
      obj[key].unitsRemaining += f.unitsRemaining;
    }
  }
  const sorted = obj => Object.entries(obj)
    .map(([key, v]) => ({ key, ...v }))
    .sort((a, b) => b.requests - a.requests || a.key.localeCompare(b.key));
  const available = db.donors.filter(d => d.available && d.consent);
  const availableByGroup = Object.fromEntries(BLOOD_GROUPS.map(g =>
    [g, available.filter(d => d.bloodGroup === g).length]));
  return {
    generatedAt: new Date().toISOString(),
    openRequests: open.length,
    unitsNeeded: open.reduce((s, r) => s + r.unitsNeeded, 0),
    unitsRemaining: open.reduce((s, r) => s + fulfilment(r).unitsRemaining, 0),
    fulfilledRequests: db.requests.filter(r => r.status === 'fulfilled').length,
    registeredDonors: db.donors.length,
    availableDonors: available.length,
    availableDonorsByGroup: availableByGroup,
    hospitals: db.hospitals.filter(h => h.type !== 'blood_bank').length,
    bloodBanks: db.hospitals.filter(h => h.type === 'blood_bank').length,
    hospitalsAndBloodBanks: db.hospitals.length,
    requestsByGroup: byGroup,
    requestsByPincode: sorted(byPincode),
    requestsByPincodeArea: sorted(byArea),
    openRequestMarkers: open.map(r => {
      const c = coordsForPincode(r.pincode);
      return { id: r.id, bloodGroup: r.bloodGroup, unitsNeeded: r.unitsNeeded,
        unitsRemaining: fulfilment(r).unitsRemaining,
        hospitalName: r.hospitalName, pincode: r.pincode, city: r.city,
        neededBy: r.neededBy, lat: c.lat, lng: c.lng, locationApprox: true,
        mapsUrl: mapsLink(`${r.hospitalName} ${r.pincode} ${r.city}`) };
    }),
  };
}

// Simple CSV parser (quoted fields supported) for hospital import.
function parseCsv(text) {
  const rows = []; let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQ = false;
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(f => f.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(f => f.trim())) rows.push(row);
  return rows;
}

// ---- HTTP ----
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'Content-Security-Policy': "default-src 'self'; " +
    "script-src 'self' https://accounts.google.com https://unpkg.com; " +
    "style-src 'self' 'unsafe-inline' https://accounts.google.com https://unpkg.com; " +
    "img-src 'self' https: data:; connect-src 'self' https://accounts.google.com; " +
    "frame-src https://accounts.google.com https://www.openstreetmap.org",
};
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, ...SEC_HEADERS });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length;
      if (size > limit) { reject(new Error('Body too large')); req.destroy(); }
      else chunks.push(c); });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}
const postHits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const hits = (postHits.get(ip) || []).filter(t => now - t < 60000);
  hits.push(now); postHits.set(ip, hits);
  return hits.length > 30;
}
const needLogin = (res, user) =>
  user ? false : (send(res, 401, { error: 'Sign in first' }), true);
const needAdmin = (res, user) =>
  isAdmin(user) ? false : (send(res, 403, { error: 'Admin only' }), true);
const needSuper = (res, user) =>
  isSuper(user) ? false
    : (send(res, 403, { error: 'Super-admin only: community admins cannot manage other admins' }), true);

async function handle(req, res, basePath = '') {
  obs.track(req, res);
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (basePath && url.pathname.startsWith(basePath))
    url.pathname = url.pathname.slice(basePath.length) || '/';
  const parts = url.pathname.split('/').filter(Boolean)
    .map(p => { try { return decodeURIComponent(p); } catch { return p; } });
  const cookiePath = basePath || '/';
  const user = sessionUser(req);
  if (obs.handleApi(req, res, url.pathname, send)) return;

  if (parts[0] === 'api') {
    try {
      if (req.method !== 'GET' && rateLimited(req.socket.remoteAddress || ''))
        return send(res, 429, { error: 'Too many requests' });

      if (parts[1] === 'config' && req.method === 'GET')
        return send(res, 200, { googleClientId: GOOGLE_CLIENT_ID || null,
          bloodGroups: BLOOD_GROUPS, compatibleDonors: COMPATIBLE_DONORS,
          disclaimer: DISCLAIMER, disclaimerShort: DISCLAIMER_SHORT,
          contactEmail: CONTACT_EMAIL, blogCategories: BLOG_CATEGORIES });
      if (parts[1] === 'stats' && req.method === 'GET')
        return send(res, 200, publicStats());
      if (parts[1] === 'me' && req.method === 'GET')
        return send(res, 200, user ? { ...publicUser(user),
          donor: donorOf(user.id) ? publicDonor(donorOf(user.id), user) : null,
          recognition: badgesFor(user.id),
          adminRequest: publicAdminRequest(latestAdminRequest(user.id)) } : null);
      if (parts[1] === 'auth' && parts[2] === 'google' && req.method === 'POST') {
        const b = await readBody(req);
        const profile = b.credential ? await verifyGoogleToken(b.credential) : null;
        if (!profile) return send(res, 401, { error: 'Google sign-in could not be verified' });
        let u = db.users.find(x => x.sub === profile.sub);
        if (!u) {
          u = { id: crypto.randomUUID(), sub: profile.sub, name: profile.name,
            email: profile.email, role: 'user',
            createdAt: new Date().toISOString() };
          db.users.push(u);
        } else { u.name = profile.name; u.email = profile.email; }
        u.role = roleForUser(u);
        const token = crypto.randomBytes(24).toString('hex');
        db.sessions[token] = u.id;
        audit(u, 'auth.signin', u.role);
        obs.event('sign_in', `sign-in: ${u.email} (${u.role})`);
        save();
        res.writeHead(200, { 'Content-Type': 'application/json', ...SEC_HEADERS,
          'Set-Cookie': `donor_session=${token}; HttpOnly; Secure; Path=${cookiePath}; SameSite=Lax; Max-Age=${30 * 86400}` });
        return res.end(JSON.stringify(publicUser(u)));
      }
      if (parts[1] === 'auth' && parts[2] === 'logout' && req.method === 'POST') {
        const m = (req.headers.cookie || '').match(/donor_session=([a-f0-9]+)/);
        if (m) delete db.sessions[m[1]];
        save();
        res.writeHead(200, { 'Content-Type': 'application/json', ...SEC_HEADERS,
          'Set-Cookie': `donor_session=; HttpOnly; Secure; Path=${cookiePath}; Max-Age=0` });
        return res.end(JSON.stringify({ ok: true }));
      }


      // ---- Blog / experiences / thank-you posts ----
      if (parts[1] === 'blog') {
        if (req.method === 'GET' && !parts[2]) {
          const category = url.searchParams.get('category') || '';
          const q = str(url.searchParams.get('q'), 200);
          const mine = url.searchParams.get('mine') === '1';
          let rows = db.blogPosts.filter(post =>
            post.status === 'approved' || isAdmin(user) ||
            (mine && user && post.authorId === user.id));
          if (mine) { if (needLogin(res, user)) return;
            rows = rows.filter(post => post.authorId === user.id); }
          else if (!isAdmin(user))
            rows = rows.filter(post => post.status === 'approved');
          else if (url.searchParams.get('status'))
            rows = rows.filter(post => post.status === url.searchParams.get('status'));
          rows = sortBlogPosts(rows
            .filter(post => !category || post.category === category)
            .filter(post => blogMatches(post, q)));
          return send(res, 200, { count: rows.length,
            posts: rows.slice(0, 200).map(post => publicBlogPost(post, user)),
            disclaimer: DISCLAIMER });
        }
        if (req.method === 'GET' && parts[2]) {
          const post = db.blogPosts.find(x => x.id === parts[2] || blogSlug(x) === parts[2]);
          if (!post || !(post.status === 'approved' || isAdmin(user) ||
              (user && post.authorId === user.id)))
            return send(res, 404, { error: 'Blog post not found' });
          return send(res, 200, { post: publicBlogPost(post, user) });
        }
        if (req.method === 'POST' && !parts[2]) {
          if (needLogin(res, user)) return;
          const b = await readBody(req);
          const title = str(b.title, 160);
          const category = str(b.category, 30) || 'experience';
          const body = str(b.body, 8000);
          if (title.length < 5) return send(res, 400, { error: 'Title required (at least 5 characters)' });
          if (!BLOG_CATEGORIES.includes(category))
            return send(res, 400, { error: 'Category must be guide, experience, thank-you or announcement' });
          if (body.length < 30) return send(res, 400, { error: 'Post body required (at least 30 characters)' });
          const now = new Date().toISOString();
          const post = { id: crypto.randomUUID(), authorId: user.id,
            authorName: user.name, authorRole: roleForUser(user),
            title, category, tags: cleanTags(b.tags), body,
            status: isAdmin(user) ? 'approved' : 'pending', seeded: false,
            featured: isAdmin(user) && b.featured !== false,
            createdAt: now, updatedAt: now,
            decidedBy: isAdmin(user) ? user.email : null,
            decidedAt: isAdmin(user) ? now : null };
          db.blogPosts.push(post);
          audit(user, 'blog.create', `${post.id} ${category} ${post.status} ${title.slice(0, 60)}`);
          save();
          return send(res, 201, { post: publicBlogPost(post, user) });
        }
        return send(res, 404, { error: 'Not found' });
      }

      // ---- Recognition wall (opt-in, name only) ----
      if (parts[1] === 'recognition' && req.method === 'GET') {
        const rows = db.donors.filter(d => d.recognitionOptIn)
          .map(d => { const r = badgesFor(d.userId);
            return { name: d.name, bloodGroup: d.bloodGroup,
              donations: r.donations, volunteerHours: r.volunteerHours,
              badges: r.badges }; })
          .filter(r => r.badges.length)
          .sort((a, b) => b.donations - a.donations ||
            b.volunteerHours - a.volunteerHours);
        return send(res, 200, { count: rows.length, recognition: rows.slice(0, 100) });
      }

      // ---- Volunteer hours (self-reported, admin-verified) ----
      if (parts[1] === 'volunteer-hours') {
        if (needLogin(res, user)) return;
        if (req.method === 'GET' && !parts[2])
          return send(res, 200, { entries: db.volunteerHours
            .filter(v => v.userId === user.id)
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
            .map(publicVolunteerHours), recognition: badgesFor(user.id) });
        if (req.method === 'POST' && !parts[2]) {
          const b = await readBody(req);
          const hours = Math.round(Number(b.hours) * 10) / 10;
          if (!(hours > 0 && hours <= 24))
            return send(res, 400, { error: 'Hours must be between 0 and 24' });
          if (!str(b.activity, 300))
            return send(res, 400, { error: 'Activity description required' });
          const v = { id: crypto.randomUUID(), userId: user.id, hours,
            activity: str(b.activity, 300), date: str(b.date, 10) || null,
            status: 'pending', source: 'self',
            createdAt: new Date().toISOString(), decidedBy: null, decidedAt: null };
          db.volunteerHours.push(v);
          audit(user, 'volunteerHours.create', `${v.id} ${hours}h pending`);
          save();
          return send(res, 201, { entry: publicVolunteerHours(v) });
        }
        return send(res, 404, { error: 'Not found' });
      }

      // ---- Contact ----
      if (parts[1] === 'contact' && req.method === 'POST') {
        const b = await readBody(req);
        const message = str(b.message, 2000);
        if (message.length < 10)
          return send(res, 400, { error: 'Message required (at least 10 characters)' });
        const m = { id: crypto.randomUUID(), name: str(b.name, 100) || (user ? user.name : ''),
          email: str(b.email, 150) || (user ? user.email : ''), message,
          createdAt: new Date().toISOString() };
        db.contactMessages.push(m);
        if (db.contactMessages.length > 500)
          db.contactMessages = db.contactMessages.slice(-500);
        audit(user, 'contact.create', m.id);
        save();
        return send(res, 201, { ok: true, contactEmail: CONTACT_EMAIL });
      }

      // ---- Community admin requests ----
      if (parts[1] === 'admin-requests') {
        if (needLogin(res, user)) return;
        if (req.method === 'GET' && parts[2] === 'me')
          return send(res, 200,
            { adminRequest: publicAdminRequest(latestAdminRequest(user.id)) });
        if (req.method === 'POST' && !parts[2]) {
          if (isSuper(user))
            return send(res, 400, { error: 'You are already the super-admin' });
          if (isAdmin(user))
            return send(res, 400, { error: 'You are already a community admin' });
          if (!donorOf(user.id))
            return send(res, 400,
              { error: 'Register as a donor first, then request admin role' });
          if (activeAdminRequest(user.id))
            return send(res, 400,
              { error: 'You already have an active admin request' });
          const b = await readBody(req);
          const reason = str(b.reason, 500);
          const area = str(b.area, 120);
          const pincode = str(b.pincode, 6) || donorOf(user.id).pincode;
          if (reason.length < 10)
            return send(res, 400,
              { error: 'Please give a short reason (at least 10 characters)' });
          if (!area)
            return send(res, 400, { error: 'Area you cover is required' });
          if (!validPincode(pincode))
            return send(res, 400, { error: 'Valid 6-digit pincode required' });
          const now = new Date().toISOString();
          const r = { id: crypto.randomUUID(), userId: user.id, reason, area,
            pincode, status: 'pending', createdAt: now, updatedAt: now,
            decidedBy: null, decidedAt: null };
          db.adminRequests.push(r);
          audit(user, 'adminRequest.create', `${r.id} ${area} ${pincode}`);
          save();
          return send(res, 201, { adminRequest: publicAdminRequest(r) });
        }
        return send(res, 404, { error: 'Not found' });
      }

      // ---- Donors ----
      if (parts[1] === 'donors' && req.method === 'GET' && !parts[2]) {
        if (needLogin(res, user)) return;
        const pincode = url.searchParams.get('pincode') || '';
        const group = url.searchParams.get('bloodGroup') || '';
        const forGroup = url.searchParams.get('forGroup') || '';
        let rows = db.donors.filter(d => d.available && d.consent)
          .filter(d => !group || d.bloodGroup === group)
          .filter(d => !forGroup || canDonate(d.bloodGroup, forGroup))
          .map(d => ({ ...publicDonor(d, user),
            pincodeScore: pincodeScore(pincode, d.pincode) }))
          .filter(d => !pincode || d.pincodeScore > 0);
        rows.sort((a, b) => b.pincodeScore - a.pincodeScore ||
          String(a.name).localeCompare(String(b.name)));
        return send(res, 200, { count: rows.length, donors: rows.slice(0, 200) });
      }
      if (parts[1] === 'donors' && parts[2] === 'me' && req.method === 'PUT') {
        if (needLogin(res, user)) return;
        const b = await readBody(req);
        const name = str(b.name, 100) || user.name;
        const bloodGroup = str(b.bloodGroup, 3).toUpperCase();
        const pincode = str(b.pincode, 6);
        const city = str(b.city, 80);
        const phone = str(b.phone, 20);
        if (!BLOOD_GROUPS.includes(bloodGroup))
          return send(res, 400, { error: 'Valid blood group required' });
        if (!validPincode(pincode))
          return send(res, 400, { error: 'Valid 6-digit pincode required' });
        if (!validPhone(phone))
          return send(res, 400, { error: 'Valid phone required (kept private)' });
        if (b.consent !== true)
          return send(res, 400, { error: 'Consent required to register as donor' });
        let d = donorOf(user.id);
        const now = new Date().toISOString();
        if (!d) {
          d = { id: crypto.randomUUID(), userId: user.id, createdAt: now };
          db.donors.push(d);
        }
        Object.assign(d, { name, bloodGroup, pincode, city, phone,
          lastDonationDate: str(b.lastDonationDate, 10) || null,
          available: b.available !== false, consent: true,
          recognitionOptIn: b.recognitionOptIn === true, updatedAt: now });
        audit(user, 'donor.upsert', `${bloodGroup} ${pincode} available=${d.available}`);
        save();
        return send(res, 200, { donor: publicDonor(d, user) });
      }
      if (parts[1] === 'donors' && parts[2] === 'me' && req.method === 'DELETE') {
        if (needLogin(res, user)) return;
        db.donors = db.donors.filter(d => d.userId !== user.id);
        audit(user, 'donor.delete', '');
        save();
        return send(res, 200, { ok: true });
      }

      // ---- Requests ----
      if (parts[1] === 'requests' && req.method === 'GET' && !parts[2]) {
        if (needLogin(res, user)) return;
        const pincode = url.searchParams.get('pincode') || '';
        const group = url.searchParams.get('bloodGroup') || '';
        const mine = url.searchParams.get('mine') === '1';
        const status = url.searchParams.get('status') || '';
        let rows = db.requests.filter(r => {
          if (isAdmin(user)) return true;
          if (r.requesterId === user.id) return true;
          return ['open', 'fulfilled'].includes(r.status); // approved only
        })
          .filter(r => !mine || r.requesterId === user.id)
          .filter(r => !status || r.status === status)
          .filter(r => !group || r.bloodGroup === group ||
            canDonate(group, r.bloodGroup))
          .map(r => ({ ...publicRequest(r, user),
            pincodeScore: pincodeScore(pincode, r.pincode) }))
          .filter(r => !pincode || r.pincodeScore > 0);
        rows.sort((a, b) => b.pincodeScore - a.pincodeScore ||
          String(a.neededBy).localeCompare(String(b.neededBy)));
        return send(res, 200, { count: rows.length, requests: rows.slice(0, 200) });
      }
      if (parts[1] === 'requests' && req.method === 'POST' && !parts[2]) {
        if (needLogin(res, user)) return;
        // Letter photo is base64 in JSON: allow ~2 MB decoded + fields.
        const b = await readBody(req, 4 * 1024 * 1024);
        const bloodGroup = str(b.bloodGroup, 3).toUpperCase();
        const unitsNeeded = b.unitsNeeded === undefined || b.unitsNeeded === '' ? 1 : Math.floor(Number(b.unitsNeeded));
        const pincode = str(b.pincode, 6);
        if (!BLOOD_GROUPS.includes(bloodGroup))
          return send(res, 400, { error: 'Valid blood group required' });
        if (!(unitsNeeded >= 1 && unitsNeeded <= 50))
          return send(res, 400, { error: 'Units needed must be 1-50' });
        if (!str(b.hospitalName, 150))
          return send(res, 400, { error: 'Hospital name required' });
        if (!validPincode(pincode))
          return send(res, 400, { error: 'Valid 6-digit pincode required' });
        if (!validPhone(b.contactPhone))
          return send(res, 400, { error: 'Valid contact phone required (kept private)' });
        const { letter, error: letterError } = parseHospitalLetter(b);
        if (letterError) return send(res, 400, { error: letterError });
        const now = new Date().toISOString();
        const r = { id: crypto.randomUUID(), requesterId: user.id,
          patientName: str(b.patientName, 100) || null, bloodGroup,
          unitsNeeded, hospitalName: str(b.hospitalName, 150), pincode,
          city: str(b.city, 80) || 'Hyderabad',
          neededBy: str(b.neededBy, 30) || new Date(Date.now() + 24 * 3600e3).toISOString().slice(0, 16),
          contactPhone: str(b.contactPhone, 20), notes: str(b.notes, 500),
          hospitalLetter: letter, shareLetter: false,
          status: 'pending_approval', contributions: [],
          createdAt: now, updatedAt: now };
        db.requests.push(r);
        audit(user, 'request.create', `${r.id} ${bloodGroup} x${unitsNeeded} ${pincode} letter=${letter.mimeType}/${letter.sizeBytes}B`);
        save();
        return send(res, 201, { request: shareRequest(r, user, basePath) });
      }
      if (parts[1] === 'requests' && parts[2]) {
        const r = db.requests.find(x => x.id === parts[2]);
        if (!r) return send(res, 404, { error: 'Request not found' });
        const approvedPublic = ['open', 'fulfilled'].includes(r.status);
        const visible = approvedPublic ||
          (user && (isAdmin(user) || r.requesterId === user.id));
        if (!visible) return send(res, 404, { error: 'Request not found' });
        // Share-link landing: approved requests viewable without login.
        if (req.method === 'GET' && !parts[3])
          return send(res, 200, { request: shareRequest(r, user, basePath) });
        // Hospital letter photo: creator/admin always; anyone else only
        // when admin enabled shareLetter on an approved request.
        if (req.method === 'GET' && parts[3] === 'letter') {
          if (!r.hospitalLetter || !r.hospitalLetter.dataUrl)
            return send(res, 404, { error: 'No hospital letter on this request' });
          const canSeeLetter = (user && (isAdmin(user) || r.requesterId === user.id)) ||
            (r.shareLetter && approvedPublic);
          if (!canSeeLetter)
            return send(res, 403, { error: 'Hospital letter is private' });
          const buf = Buffer.from(r.hospitalLetter.dataUrl.split(',')[1] || '', 'base64');
          res.writeHead(200, { 'Content-Type': r.hospitalLetter.mimeType || 'image/jpeg',
            'Content-Length': buf.length, ...SEC_HEADERS });
          return res.end(buf);
        }
        if (needLogin(res, user)) return;

        if (req.method === 'POST' && parts[3] === 'cancel') {
          if (!(isAdmin(user) || r.requesterId === user.id))
            return send(res, 403, { error: 'Only requester or admin can cancel' });
          r.status = 'cancelled'; r.updatedAt = new Date().toISOString();
          audit(user, 'request.cancel', r.id); save();
          return send(res, 200, { request: publicRequest(r, user) });
        }
        if (req.method === 'POST' && parts[3] === 'contributions') {
          if (!(isAdmin(user) || r.requesterId === user.id))
            return send(res, 403, { error: 'Only requester or admin can record donor-connect units' });
          const b = await readBody(req);
          const units = Math.floor(Number(b.units));
          if (!(units >= 1 && units <= 50))
            return send(res, 400, { error: 'Units must be 1-50' });
          r.contributions ||= [];
          r.contributions.push({ id: crypto.randomUUID(), units,
            sourceName: str(b.sourceName, 150) || 'Blood bank',
            recordedBy: user.email, at: new Date().toISOString() });
          r.updatedAt = new Date().toISOString();
          audit(user, 'request.contribution', `${r.id} +${units} from ${str(b.sourceName, 60)}`);
          maybeFulfil(r, user); save();
          return send(res, 200, { request: publicRequest(r, user) });
        }
        if (req.method === 'POST' && parts[3] === 'respond') {
          if (r.status !== 'open')
            return send(res, 400, { error: 'Request is not open for responses' });
          const donor = donorOf(user.id);
          if (!donor || !donor.available || !donor.consent)
            return send(res, 400, { error: 'Register as an available donor first' });
          if (!canDonate(donor.bloodGroup, r.bloodGroup))
            return send(res, 400, { error: `Your ${donor.bloodGroup} blood cannot be given to a ${r.bloodGroup} patient. Compatible donor groups: ${COMPATIBLE_DONORS[r.bloodGroup].join(', ')}` });
          if (db.responses.some(x => x.requestId === r.id && x.userId === user.id &&
              x.stage !== 'withdrawn'))
            return send(res, 400, { error: 'You have already responded to this request' });
          const b = await readBody(req);
          const unitsPledged = Math.min(5, Math.max(1,
            Math.floor(Number(b.unitsPledged) || 1)));
          const now = new Date().toISOString();
          const resp = { id: crypto.randomUUID(), requestId: r.id,
            donorId: donor.id, userId: user.id, unitsPledged, unitsDonated: 0,
            stage: 'responded', createdAt: now, updatedAt: now };
          db.responses.push(resp);
          audit(user, 'response.create', `${r.id} pledged ${unitsPledged}`);
          save();
          return send(res, 201, { response: publicResponse(resp, user, r),
            request: publicRequest(r, user) });
        }
      }

      // ---- Responses (stage transitions) ----
      if (parts[1] === 'responses' && parts[2] && req.method === 'PUT') {
        if (needLogin(res, user)) return;
        const resp = db.responses.find(x => x.id === parts[2]);
        if (!resp) return send(res, 404, { error: 'Response not found' });
        const r = db.requests.find(x => x.id === resp.requestId);
        const b = await readBody(req);
        const stage = str(b.stage, 20);
        const isDonor = resp.userId === user.id;
        const isRequester = r && r.requesterId === user.id;
        const allowed = {
          confirmed: isRequester || isAdmin(user),
          donated: isDonor || isRequester || isAdmin(user),
          completed: isDonor || isRequester || isAdmin(user),
          withdrawn: isDonor || isAdmin(user),
        };
        if (!(stage in allowed))
          return send(res, 400, { error: 'Stage must be confirmed, donated, completed or withdrawn' });
        if (!allowed[stage])
          return send(res, 403, { error: 'Not allowed to set this stage' });
        resp.stage = stage;
        if (['donated', 'completed'].includes(stage))
          resp.unitsDonated = Math.min(5, Math.max(1,
            Math.floor(Number(b.unitsDonated) || resp.unitsPledged)));
        resp.updatedAt = new Date().toISOString();
        audit(user, 'response.stage', `${resp.id} -> ${stage}`);
        if (r) maybeFulfil(r, user);
        save();
        return send(res, 200, { response: publicResponse(resp, user, r),
          request: r ? publicRequest(r, user) : null });
      }

      // ---- Hospitals / blood banks ----
      if (parts[1] === 'hospitals' && req.method === 'GET' && !parts[2]) {
        const pincode = url.searchParams.get('pincode') || '';
        const q = (url.searchParams.get('q') || '').toLowerCase();
        const type = url.searchParams.get('type') || '';
        let rows = db.hospitals
          .filter(h => !type || h.type === type)
          .filter(h => !q || `${h.name} ${h.city}`.toLowerCase().includes(q))
          .map(h => ({ ...publicHospital(h),
            pincodeScore: pincodeScore(pincode, h.pincode) }))
          .filter(h => !pincode || h.pincodeScore > 0);
        rows.sort((a, b) => b.pincodeScore - a.pincodeScore ||
          a.name.localeCompare(b.name));
        return send(res, 200, { count: rows.length, hospitals: rows.slice(0, 300) });
      }
      if (parts[1] === 'hospitals' && req.method === 'POST' && parts[2] === 'import') {
        if (needLogin(res, user) || needAdmin(res, user)) return;
        const b = await readBody(req, 2 * 1024 * 1024);
        const rows = parseCsv(String(b.csv || ''));
        if (!rows.length) return send(res, 400, { error: 'CSV required: name,type,pincode,city,phone[,lat,lng]' });
        const start = /name/i.test(rows[0][0] || '') ? 1 : 0;
        let added = 0, skipped = 0;
        for (const row of rows.slice(start)) {
          const [name, type, pincode, city, phone, latRaw, lngRaw] = row.map(x => str(x, 150));
          if (!name || !validPincode(pincode)) { skipped++; continue; }
          if (db.hospitals.some(h => h.name.toLowerCase() === name.toLowerCase() &&
              h.pincode === pincode)) { skipped++; continue; }
          const c = (validLat(latRaw) && validLng(lngRaw) && latRaw !== '')
            ? { lat: Number(latRaw), lng: Number(lngRaw), locationApprox: false }
            : coordsForPincode(pincode);
          db.hospitals.push({ id: crypto.randomUUID(), name,
            type: type === 'blood_bank' ? 'blood_bank' : 'hospital',
            pincode, city: city || '', phone: phone || '', ...c,
            createdAt: new Date().toISOString() });
          added++;
        }
        audit(user, 'hospital.import', `added=${added} skipped=${skipped}`);
        save();
        return send(res, 200, { added, skipped, total: db.hospitals.length });
      }
      if (parts[1] === 'hospitals' && (req.method === 'POST' || req.method === 'PUT' ||
          req.method === 'DELETE')) {
        if (needLogin(res, user) || needAdmin(res, user)) return;
        if (req.method === 'DELETE') {
          const before = db.hospitals.length;
          db.hospitals = db.hospitals.filter(h => h.id !== parts[2]);
          audit(user, 'hospital.delete', parts[2]); save();
          return send(res, 200, { ok: db.hospitals.length < before });
        }
        const b = await readBody(req);
        const name = str(b.name, 150), pincode = str(b.pincode, 6);
        if (!name || !validPincode(pincode))
          return send(res, 400, { error: 'Name and valid pincode required' });
        let h = req.method === 'PUT'
          ? db.hospitals.find(x => x.id === parts[2]) : null;
        if (req.method === 'PUT' && !h)
          return send(res, 404, { error: 'Hospital not found' });
        if (!h) { h = { id: crypto.randomUUID(), createdAt: new Date().toISOString() };
          db.hospitals.push(h); }
        const hasCoords = b.lat !== undefined && b.lat !== '' &&
          validLat(b.lat) && validLng(b.lng);
        if (b.lat !== undefined && b.lat !== '' && !hasCoords)
          return send(res, 400, { error: 'Valid lat/lng required' });
        Object.assign(h, { name, pincode, city: str(b.city, 80),
          phone: str(b.phone, 20),
          type: b.type === 'blood_bank' ? 'blood_bank' : 'hospital',
          ...(hasCoords
            ? { lat: Number(b.lat), lng: Number(b.lng), locationApprox: false }
            : (validLat(h.lat) ? {} : coordsForPincode(pincode))) });
        audit(user, 'hospital.upsert', `${name} ${pincode}`); save();
        return send(res, 200, { hospital: publicHospital(h) });
      }

      // ---- Admin (community admins + super-admin) ----
      if (parts[1] === 'admin') {
        if (needLogin(res, user) || needAdmin(res, user)) return;
        // Managing other admins is super-admin only.
        if (parts[2] === 'admin-requests') {
          if (needSuper(res, user)) return;
          if (req.method === 'GET' && !parts[3]) {
            const status = url.searchParams.get('status') || '';
            const rows = db.adminRequests
              .filter(r => !status || r.status === status)
              .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
              .map(publicAdminRequest);
            return send(res, 200, { count: rows.length, adminRequests: rows });
          }
          if (req.method === 'PUT' && parts[3]) {
            const r = db.adminRequests.find(x => x.id === parts[3]);
            if (!r) return send(res, 404, { error: 'Admin request not found' });
            const b = await readBody(req);
            const action = str(b.action, 20);
            const transitions = { approve: ['pending', 'approved'],
              reject: ['pending', 'rejected'], revoke: ['approved', 'revoked'] };
            const tr = transitions[action];
            if (!tr) return send(res, 400,
              { error: 'Action must be approve, reject or revoke' });
            if (r.status !== tr[0]) return send(res, 400,
              { error: `Cannot ${action} a ${r.status} admin request` });
            r.status = tr[1];
            r.decidedBy = user.email;
            r.decidedAt = new Date().toISOString();
            r.updatedAt = r.decidedAt;
            const target = db.users.find(x => x.id === r.userId);
            if (target) target.role = roleForUser(target);
            audit(user, 'adminRequest.' + action,
              `${r.id} ${target ? target.email : r.userId} ${r.area} ${r.pincode}`);
            save();
            return send(res, 200, { adminRequest: publicAdminRequest(r) });
          }
          return send(res, 404, { error: 'Not found' });
        }
        if (parts[2] === 'overview' && req.method === 'GET')
          return send(res, 200, {
            users: db.users.length, donors: db.donors.length,
            availableDonors: db.donors.filter(d => d.available).length,
            requests: db.requests.length,
            pendingApproval: db.requests.filter(r => r.status === 'pending_approval').length,
            open: db.requests.filter(r => r.status === 'open').length,
            fulfilled: db.requests.filter(r => r.status === 'fulfilled').length,
            hospitals: db.hospitals.length, responses: db.responses.length,
            pendingBlogPosts: db.blogPosts.filter(x => x.status === 'pending').length,
            pendingVolunteerHours: db.volunteerHours.filter(x => x.status === 'pending').length,
            contactMessages: db.contactMessages.length,
            pendingAdminRequests: db.adminRequests.filter(r => r.status === 'pending').length,
            communityAdmins: db.adminRequests.filter(r => r.status === 'approved').length });
        if (parts[2] === 'requests' && req.method === 'GET') {
          const status = url.searchParams.get('status') || '';
          const rows = db.requests.filter(r => !status || r.status === status)
            .map(r => publicRequest(r, user));
          return send(res, 200, { count: rows.length, requests: rows });
        }
        if (parts[2] === 'requests' && parts[3] && req.method === 'PUT') {
          const r = db.requests.find(x => x.id === parts[3]);
          if (!r) return send(res, 404, { error: 'Request not found' });
          const b = await readBody(req);
          const action = str(b.action, 20);
          if (typeof b.shareLetter === 'boolean') {
            if (b.shareLetter && !(r.hospitalLetter && r.hospitalLetter.dataUrl))
              return send(res, 400, { error: 'This request has no hospital letter to share' });
            r.shareLetter = b.shareLetter;
            audit(user, 'admin.request.shareLetter', `${r.id} shareLetter=${b.shareLetter}`);
          }
          const next = { approve: 'open', reject: 'rejected',
            fulfil: 'fulfilled', cancel: 'cancelled', reopen: 'open' }[action];
          if (!next && typeof b.shareLetter !== 'boolean') return send(res, 400,
            { error: 'Action must be approve, reject, fulfil, cancel or reopen' });
          if (next) {
            r.status = next;
            audit(user, 'admin.request.' + action, r.id);
          }
          r.updatedAt = new Date().toISOString();
          save();
          return send(res, 200, { request: publicRequest(r, user) });
        }

        if (parts[2] === 'blog') {
          if (req.method === 'GET' && !parts[3]) {
            const status = url.searchParams.get('status') || '';
            const rows = sortBlogPosts(db.blogPosts
              .filter(x => !status || x.status === status)
              .filter(x => blogMatches(x, str(url.searchParams.get('q'), 200))));
            return send(res, 200, { count: rows.length,
              posts: rows.map(x => publicBlogPost(x, user)) });
          }
          if (req.method === 'PUT' && parts[3]) {
            const post = db.blogPosts.find(x => x.id === parts[3]);
            if (!post) return send(res, 404, { error: 'Blog post not found' });
            const b = await readBody(req);
            const next = { approve: 'approved', reject: 'rejected' }[str(b.action, 20)];
            if (!next && typeof b.featured !== 'boolean')
              return send(res, 400, { error: 'Action must be approve or reject, or featured true/false' });
            const nowIso = new Date().toISOString();
            if (next) {
              post.status = next; post.decidedBy = user.email; post.decidedAt = nowIso;
              if (next === 'rejected') post.featured = false;
              // Approving an admin-authored post features it (admin can unfeature).
              else if (post.seeded || post.authorRole === 'admin' ||
                  post.authorRole === 'super')
                post.featured = true;
              audit(user, 'admin.blog.' + str(b.action, 20), `${post.id} ${post.title.slice(0, 60)}`);
            }
            if (typeof b.featured === 'boolean') {
              if (post.status !== 'approved')
                return send(res, 400, { error: 'Only approved posts can be featured' });
              post.featured = b.featured;
              audit(user, 'admin.blog.' + (b.featured ? 'feature' : 'unfeature'),
                `${post.id} ${post.title.slice(0, 60)}`);
            }
            post.updatedAt = nowIso;
            save();
            return send(res, 200, { post: publicBlogPost(post, user) });
          }
          return send(res, 404, { error: 'Not found' });
        }
        if (parts[2] === 'volunteer-hours') {
          if (req.method === 'GET' && !parts[3]) {
            const status = url.searchParams.get('status') || '';
            const rows = db.volunteerHours.filter(x => !status || x.status === status)
              .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
            return send(res, 200, { count: rows.length,
              entries: rows.map(publicVolunteerHours) });
          }
          if (req.method === 'POST' && !parts[3]) {
            // Admin logs verified hours directly for a user (by email).
            const b = await readBody(req);
            const target = db.users.find(u =>
              u.id === b.userId || u.email.toLowerCase() === str(b.email, 150).toLowerCase());
            if (!target) return send(res, 404, { error: 'User not found (they must sign in first)' });
            const hours = Math.round(Number(b.hours) * 10) / 10;
            if (!(hours > 0 && hours <= 24))
              return send(res, 400, { error: 'Hours must be between 0 and 24' });
            const v = { id: crypto.randomUUID(), userId: target.id, hours,
              activity: str(b.activity, 300) || 'Community volunteering',
              date: str(b.date, 10) || null, status: 'verified', source: 'admin',
              createdAt: new Date().toISOString(),
              decidedBy: user.email, decidedAt: new Date().toISOString() };
            db.volunteerHours.push(v);
            audit(user, 'admin.volunteerHours.create', `${v.id} ${target.email} ${hours}h verified`);
            save();
            return send(res, 201, { entry: publicVolunteerHours(v) });
          }
          if (req.method === 'PUT' && parts[3]) {
            const v = db.volunteerHours.find(x => x.id === parts[3]);
            if (!v) return send(res, 404, { error: 'Volunteer-hours entry not found' });
            const b = await readBody(req);
            const next = { verify: 'verified', approve: 'verified', reject: 'rejected' }[str(b.action, 20)];
            if (!next) return send(res, 400, { error: 'Action must be verify or reject' });
            v.status = next; v.decidedBy = user.email;
            v.decidedAt = new Date().toISOString();
            audit(user, 'admin.volunteerHours.' + next, `${v.id} ${v.hours}h`);
            save();
            return send(res, 200, { entry: publicVolunteerHours(v) });
          }
          return send(res, 404, { error: 'Not found' });
        }
        if (parts[2] === 'contact' && req.method === 'GET')
          return send(res, 200, { count: db.contactMessages.length,
            messages: [...db.contactMessages].reverse().slice(0, 100) });
        if (parts[2] === 'donors' && req.method === 'GET')
          return send(res, 200, { count: db.donors.length,
            donors: db.donors.map(d => publicDonor(d, user)) });
        if (parts[2] === 'audit' && req.method === 'GET') {
          const limit = Math.min(Number(url.searchParams.get('limit') || 100), AUDIT_MAX);
          return send(res, 200, { audit: db.audit.slice(-limit).reverse() });
        }
        return send(res, 404, { error: 'Not found' });
      }

      return send(res, 404, { error: 'Not found' });
    } catch (e) {
      console.error('api error:', e.message);
      return send(res, 400, { error: e.message });
    }
  }

  // Separate pages (SPA shell): /, /request, /requests, /donate,
  // /hospitals, /blog, /blog/<slug>, /recognition, /about, /contact,
  // /admin. Frontend routes by pathname; ?request=<id> alias on home.
  const PAGE_ROUTES = ['request', 'requests', 'donate', 'hospitals',
    'blog', 'recognition', 'about', 'contact', 'admin'];
  const isPage = url.pathname === '/' || url.pathname === '/index.html' ||
    PAGE_ROUTES.includes(parts[0]) && (parts.length === 1 ||
      (parts[0] === 'blog' && parts.length === 2));
  const file = isPage ? 'index.html' : url.pathname.slice(1);
  const filePath = path.join(PUBLIC_DIR, path.normalize(file));
  if (!filePath.startsWith(PUBLIC_DIR) || !MIME[path.extname(filePath)])
    return send(res, 404, { error: 'Not found' });
  fs.readFile(filePath, (err, content) => {
    if (err) return send(res, 404, { error: 'Not found' });
    if (isPage) // absolute asset paths so nested /blog/<slug> works
      content = content.toString()
        .replace('href="style.css"', `href="${basePath}/style.css"`)
        .replace('src="app.js"', `src="${basePath}/app.js"`);
    send(res, 200, content, MIME[path.extname(filePath)]);
  });
}

let initPromise = null;
function init() {
  if (!initPromise) {
    initPromise = initDb().catch(e => console.error('DB init failed:', e.message))
      .then(() => { audit(null, 'app.up',
        `${db.hospitals.length} hospitals, ${db.donors.length} donors`); save(); });
  }
  return initPromise;
}

if (require.main === module) {
  const server = http.createServer((req, res) => handle(req, res, ''));
  init().finally(() => {
    server.listen(PORT, () =>
      console.log(`Donor Connect on http://localhost:${PORT}`));
  });
}

module.exports = { handle, init, obs, canDonate, pincodeScore, COMPATIBLE_DONORS, coordsForPincode, publicStats, shareRequest, badgesFor, DISCLAIMER, DISCLAIMER_SHORT };

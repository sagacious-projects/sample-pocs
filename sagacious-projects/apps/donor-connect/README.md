# Donor Connect

Blood donor / blood-request matching POC. Donors register, anyone signed
in can request blood, **admin approves before a request is visible to
donors**, contacts stay private until a donor volunteers, and fulfilment
is tracked unit by unit (donor pledges + blood-bank contributions).

- Live (after deploy): https://sagacious-projects.onrender.com/donor-connect/
- Footer version: v0.9 (increment every deploy)
- Testing/draft notice stays in the UI until the owner says otherwise.
  In a real emergency, call the hospital / blood bank directly.

## Pages

Separate pages under `/donor-connect` (nav header; server serves the
SPA shell, frontend routes by pathname), structured like established
Indian portals (eRaktKosh / Friends2Support / BloodConnect / IRCS —
Find Blood / Donate / Request / Blood Banks / Learn):

- `/` Home — live map/stats, quick actions, trusted external links
  (eRaktKosh, Indian Red Cross Society, Friends2Support, BloodConnect;
  linked only, no donor data copied)
- `/request` create a blood request · `/requests` browse open requests
  (`/?request=<id>` share link still works as an alias)
- `/donate` donor registration · `/hospitals` hospitals & blood banks
- `/blog` searchable blog · `/blog/<slug>` individual post page
- `/recognition` · `/about` (incl. external links) · `/contact` ·
  `/admin` (admins only)

## Features

- **Donors**: Google sign-in, register name, blood group (8 groups),
  pincode, city, phone (private), last donation date, available toggle,
  explicit consent. Search by pincode (exact = 100, first-3 = 60,
  first-2 = 30, first digit = 10) and by patient blood group using the
  RBC compatibility matrix (O- universal donor, AB+ universal recipient).
- **Requests (easy + shareable)**: one-screen minimal form — blood
  group, units (default 1), hospital (datalist of known hospitals,
  pincode auto-filled), pincode, needed-by (default +24h), contact
  phone (private), and a **required hospital letter photo**; patient
  name/city (default Hyderabad)/notes under "Optional details". The
  letter photo is resized/compressed on-device to JPEG ~1200px with
  preview + replace/remove before submit; the server re-validates
  presence, image type (JPEG/PNG/WebP magic bytes) and decoded size
  (≤ 2 MB) and rejects requests without it. The letter is **private**:
  visible only to the creator and admin (admin approval UI shows it),
  never in list/share payloads, and served only via
  `GET /requests/:id/letter`. After approval the share page shows a
  "✅ Hospital letter verified by admin" badge instead of the image,
  unless admin toggles `shareLetter` on (then the image is visible on
  the share page; toggle off makes it private again). Requests created
  before this rule are grandfathered and marked "No hospital letter
  (older request)". On creation a share panel shows a **WhatsApp
  share button** (`wa.me` prefilled "Urgent: <group> blood needed —
  <units> unit(s) at <hospital>, <pincode>. Can you donate? <link>"),
  Copy link, and the public link `/donor-connect/?request=<id>`
  (also on the creator's request cards). Share-link landing shows the
  request, then inline donor registration (Google sign-in + donor form
  prefilled with the request's blood group/pincode/city — donor confirms
  their own group), then **Volunteer** with pledged units, enabled only
  if the donor's group is compatible; incompatible donors see why
  (compatible groups listed) and are asked to share instead. Approved
  requests are publicly viewable via the link with patient name, notes,
  responder identities and all phones stripped; pending requests are
  404 to everyone except creator (sees "awaiting admin approval") and
  admin, and the landing shows a generic awaiting-approval message.
  Lifecycle: `pending_approval → open` (admin approve) / `rejected`,
  then `fulfilled` (auto when donated + blood-bank units ≥ needed) or
  `cancelled`. Only approved (`open`/`fulfilled`) requests are visible
  to other users; requester and admin see all of theirs.
- **Privacy**: hospital letter photos may contain patient details, so
  they are creator/admin-only by default (see above). Donor phone is
  never in API responses to others — only
  to the donor, admin, or a requester the donor has volunteered for.
  Request contact phone likewise only to requester, admin, or a donor
  who has responded to that request. Audit log never contains phones.
- **Responses**: a registered, available, compatible donor responds with
  units pledged; stages `responded → confirmed → donated/completed`, or
  `withdrawn`. Multiple donors can fulfil one request; requester/admin
  can also record blood-bank contributions. Fulfilment block reports
  pledged / donated / blood-bank / fulfilled / remaining.
- **Hospitals & blood banks**: ~30 seeded Hyderabad entries with
  pincodes (verify phones before relying on them), public search by
  name/pincode/type, admin CRUD + CSV import
  (`name,type,pincode,city,phone[,lat,lng]`; type `hospital` or
  `blood_bank`; missing coordinates fall back to pincode centroid).
- **Landing (live, public)**: stat cards (open requests, units still
  needed, available/registered donors, hospitals & blood banks,
  fulfilled), per-blood-group chips (requests / units / available
  donors), open requests by pincode area, and a Leaflet +
  OpenStreetMap-tile map (CDN, no API key; list fallback if the CDN is
  blocked). Hospital/blood-bank markers use approximate seeded
  lat/lng; open-request markers are approximate by pincode centroid
  (Hyderabad-centre fallback). "Use my location" (browser geolocation,
  never sent to the server) centres the map and sorts nearest
  hospitals/blood banks and open requests by distance. Stats refresh
  every 60 seconds. Public stats expose counts and approved open
  requests only — no patient names, no phones, nothing pending
  approval.
- **Community admins**: registered donors can request admin role from
  the Donate tab (reason + area/pincode they cover; one active
  pending/approved request per user, rejected/revoked may re-apply).
  Roles resolve fresh on every request: `super`
  (`nithin.krishna.t@gmail.com`, approves/rejects/revokes community
  admins), `admin` (approved community admin — approve/reject blood
  requests, hospital CRUD/import, share-letter toggle, donor list,
  audit log; cannot manage other admins), `user`. Approval/revoke
  takes effect immediately without re-login. Admin tab shows pending
  admin requests + current community admins to the super-admin only;
  header badge shows super/community admin. Every role change is
  audit-logged (`adminRequest.create/approve/reject/revoke`).
- **Blog / About / Contact**: Blog tab with seeded guides (how donating
  works, how to request, donor health/eligibility basics, after-donation
  care, scam-safety guide). Blog is searchable by title, body, tags, category and author
  (`GET /blog?q=&category=`, search box in the Blog tab). Signed-in users
  can post experiences and thank-you notes
  (`guide`/`experience`/`thank-you`/`announcement`, optional comma-separated
  tags);
  non-admin posts are `pending` until an admin approves/rejects them in
  the Admin tab (admin posts publish immediately). **Admin-authored and
  seeded guide posts are featured** (`featured: true`): they show first
  in the Blog tab under a "⭐ Featured" section with a ⭐ Featured badge,
  including in search results (featured first, then newest). Admins can
  toggle featured on any approved post (`PUT /admin/blog/:id
  {featured}`; ☆ Unfeature / ⭐ Feature button on the card); rejecting a
  post clears featured, and only approved posts can be featured. About tab explains the
  project; Contact shows sagacious.projects@gmail.com plus a message form
  stored for admins (`dc_contact_messages`, Admin tab list).
- **Disclaimer everywhere**: banner, footer, About, share panel, shared
  request page and the WhatsApp/`shareText` message all carry it:
  Donor Connect only connects people; donation is voluntary and unpaid —
  never pay money, beware scams, verify the patient/hospital letter;
  medical decisions are made by the hospital / blood bank. Also exposed
  as `disclaimer`/`disclaimerShort` in `GET /config` and appended to
  `shareText` for mobile clients.
- **Recognition**: medals computed from completed donations
  (🩸 first, 🥉 3, 🥈 5, 🥇 10), admin-verified volunteer hours
  (🤝 5h, 🌟 25h) and community-admin role (🛡️). Donors log volunteer
  time (self-reported, `pending` until admin verifies; admins can also
  log verified hours for a user by email). Profile badges show in the
  Donate tab and donor search; the public Recognition wall lists only
  donors who ticked the opt-in, name + blood group + counts + badges,
  never contact details.
- **Security**: Google ID-token verification (audience-checked),
  httpOnly/Secure session cookie scoped to `/donor-connect`, role
  (`super`/`admin`/`user`) resolved on every request from email +
  approved `dc_admin_requests`, POST rate limit (30/min/IP),
  CSP + security headers, input validation, audit log of sign-ins and
  every state change.

## API (JSON, designed for future iOS/Android apps)

Base: `/donor-connect/api` (standalone: `/api`). Session cookie auth
today; mobile apps will later send the Google ID token to
`POST /auth/google` and reuse the session, or move to bearer tokens.

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/config` | public | Google client id, blood groups, compatibility |
| GET | `/stats` | public | live landing stats + open-request map markers (no private data) |
| GET | `/me` | any | current user + own donor profile, or null |
| POST | `/auth/google` `{credential}` | public | sign in |
| POST | `/auth/logout` | user | sign out |
| GET | `/donors?pincode=&bloodGroup=&forGroup=` | user | available donors, phones hidden |
| PUT | `/donors/me` | user | create/update own donor profile |
| DELETE | `/donors/me` | user | remove donor profile |
| GET | `/requests?pincode=&bloodGroup=&mine=1&status=` | user | approved + own requests |
| POST | `/requests` | user | create request (pending approval); `hospitalLetterPhoto` data URL required |
| GET | `/requests/:id/letter` | creator/admin (public if `shareLetter` + approved) | hospital letter image |
| GET | `/requests/:id` | public/user | share-link view: approved public (private fields stripped); pending creator/admin only; includes `sharePath`/`shareText` |
| POST | `/requests/:id/respond` `{unitsPledged}` | donor | volunteer for a request |
| POST | `/requests/:id/contributions` `{units,sourceName}` | requester/admin | blood-bank units |
| POST | `/requests/:id/cancel` | requester/admin | cancel |
| PUT | `/responses/:id` `{stage,unitsDonated?}` | donor/requester/admin | stage transition |
| GET | `/hospitals?q=&pincode=&type=` | public | hospitals / blood banks |
| POST/PUT/DELETE | `/hospitals[/:id]` | admin | manage entries |
| POST | `/hospitals/import` `{csv}` | admin | CSV import |
| GET | `/admin/overview` | admin | counts |
| GET | `/admin/requests?status=` | admin | all requests |
| PUT | `/admin/requests/:id` `{action?,shareLetter?}` | admin | approve/reject/fulfil/cancel/reopen; toggle public letter sharing |
| GET | `/admin/donors` | admin | all donors |
| GET | `/admin/audit?limit=` | admin | audit log |
| POST | `/admin-requests` `{reason,area,pincode}` | donor | request community-admin role (one active per user) |
| GET | `/admin-requests/me` | user | own latest admin request |
| GET | `/admin/admin-requests?status=` | super | list admin requests |
| PUT | `/admin/admin-requests/:id` `{action}` | super | approve / reject / revoke community admin |
| GET | `/blog?q=&category=&mine=1` | public/user | searchable approved posts (title/body/tags/category/author; own incl. pending with `mine=1`; admin sees all), featured first then newest, each with `featured` flag |
| GET | `/blog/:id` | public/user | approved post (pending: author/admin only) |
| POST | `/blog` `{title,category,tags?,body,featured?}` | user | submit post (pending admin approval; admin publishes immediately and featured unless `featured:false`) |
| GET | `/recognition` | public | opt-in recognition wall (name + badges only) |
| GET/POST | `/volunteer-hours` | user | own entries / log self-reported hours (pending verification) |
| POST | `/contact` `{name,email,message}` | public | contact message for admins |
| GET | `/admin/blog?status=` | admin | blog moderation list |
| PUT | `/admin/blog/:id` `{action?,featured?}` | admin | approve / reject blog post; toggle featured on an approved post |
| GET | `/admin/volunteer-hours?status=` | admin | volunteer-hours list |
| POST | `/admin/volunteer-hours` `{email,hours,activity}` | admin | log verified hours for a user |
| PUT | `/admin/volunteer-hours/:id` `{action}` | admin | verify / reject self-reported hours |
| GET | `/admin/contact` | admin | contact messages |

## Storage / data model

Gateway pattern: zero-dependency Node, state as one JSONB row in Neon
Postgres free table **`app_state_donorconnect`** (env
`DONOR_STATE_TABLE` override, validated identifier) via the shared
gateway `DATABASE_URL`; local `data/donorconnect.json` (gitignored) for
dev. Logical tables use the **`dc_` prefix**: `dc_users`, `dc_donors`,
`dc_requests`, `dc_responses`, `dc_hospitals`, `dc_admin_requests`,
`dc_blog_posts`, `dc_volunteer_hours`, `dc_contact_messages`, `dc_audit`.

Hospital letter photos are currently stored as base64 data URLs inside
the JSONB state. That is a size concern: each letter adds up to ~2 MB
(typically a few hundred KB after client resize) to the single state
row, which is rewritten on every save and counts against Neon free
storage. Migration path: move letters to object storage (or a
`dc_request_letters` bytea table) with only a key/URL in
`dc_requests`, keeping the same `GET /requests/:id/letter` access rules.

A separate Postgres schema / real tables is not possible inside the
JSONB-state pattern. Migration path when this graduates (e.g. for the
mobile apps): create schema `donor_connect` (or keep `dc_` prefixed
tables in `public`), one table per logical entity above with the same
field names, move phone columns behind row-level checks mirroring the
privacy rules in `publicDonor`/`publicRequest`, and keep this JSON API
unchanged so web + mobile clients do not break. In Oracle terms that is
the equivalent of a separate schema/user owning `dc_*` tables with
grants only to the app user.

## Env

- `GOOGLE_CLIENT_ID` — shared gateway OAuth client (public identifier).
- `DATABASE_URL` — Neon connection string, Render secret env only.
- `DONOR_STATE_TABLE` — optional, defaults `app_state_donorconnect`.
- `PORT` — set by Render.

Free only: Render free + Neon free, no billing, no payment method.

## Roadmap

- Notifications (email/WhatsApp) to compatible nearby donors on approval.
- Donor eligibility reminders (90-day gap), verified donor badge.
- Real `dc_*` tables + bearer-token auth for iOS/Android.
- Move hospital letter photos from JSONB data URLs to object storage.
- Import official hospital/blood-bank datasets per city/state.
- Component requests (platelets/plasma), rare-group alerts.

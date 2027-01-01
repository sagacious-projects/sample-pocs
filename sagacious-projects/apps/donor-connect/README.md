# Donor Connect

Blood donor / blood-request matching POC. Donors register, anyone signed
in can request blood, **admin approves before a request is visible to
donors**, contacts stay private until a donor volunteers, and fulfilment
is tracked unit by unit (donor pledges + blood-bank contributions).

- Live (after deploy): https://sagacious-projects.onrender.com/donor-connect/
- Footer version: v0.3 (increment every deploy)
- Testing/draft notice stays in the UI until the owner says otherwise.
  In a real emergency, call the hospital / blood bank directly.

## Features

- **Donors**: Google sign-in, register name, blood group (8 groups),
  pincode, city, phone (private), last donation date, available toggle,
  explicit consent. Search by pincode (exact = 100, first-3 = 60,
  first-2 = 30, first digit = 10) and by patient blood group using the
  RBC compatibility matrix (O- universal donor, AB+ universal recipient).
- **Requests (easy + shareable)**: one-screen minimal form — blood
  group, units (default 1), hospital (datalist of known hospitals,
  pincode auto-filled), pincode, needed-by (default +24h), contact
  phone (private); patient name/city (default Hyderabad)/notes under
  "Optional details". On creation a share panel shows a **WhatsApp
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
- **Privacy**: donor phone is never in API responses to others — only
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
- **Admin** (`nithin.krishna.t@gmail.com`): overview counts, approve /
  reject / fulfil / cancel / reopen requests, donor list, hospital
  CRUD/import, audit log.
- **Security**: Google ID-token verification (audience-checked),
  httpOnly/Secure session cookie scoped to `/donor-connect`, role
  derived from email on every request, POST rate limit (30/min/IP),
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
| POST | `/requests` | user | create request (pending approval) |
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
| PUT | `/admin/requests/:id` `{action}` | admin | approve/reject/fulfil/cancel/reopen |
| GET | `/admin/donors` | admin | all donors |
| GET | `/admin/audit?limit=` | admin | audit log |

## Storage / data model

Gateway pattern: zero-dependency Node, state as one JSONB row in Neon
Postgres free table **`app_state_donorconnect`** (env
`DONOR_STATE_TABLE` override, validated identifier) via the shared
gateway `DATABASE_URL`; local `data/donorconnect.json` (gitignored) for
dev. Logical tables use the **`dc_` prefix**: `dc_users`, `dc_donors`,
`dc_requests`, `dc_responses`, `dc_hospitals`, `dc_audit`.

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
- Import official hospital/blood-bank datasets per city/state.
- Component requests (platelets/plasma), rare-group alerts.

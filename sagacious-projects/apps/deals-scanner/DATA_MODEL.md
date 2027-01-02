# Deals Scanner — Data Model

> Verified against `server.js` (v1.8). This is a POC: there are **no real
> relational tables yet** except one Neon state table. All "tables" below
> are logical entities inside a single JSON document. Relations are
> enforced in code, not by database foreign keys.

## 1. Storage at a glance

| Layer | Where | Shape |
|---|---|---|
| Production (gateway) | Neon Postgres, table `app_state_deals` (env `DEALS_STATE_TABLE` overrides; identifier validated `^[a-z_][a-z0-9_]*$`) | **One row**: `id int PRIMARY KEY` (always `1`), `data jsonb NOT NULL` = whole app state |
| Local dev | `data/deals.json` | Same JSON document |
| In memory | `let db` in `server.js` | Loaded once at `init()`; mutated directly; `save()` persists whole document (Neon: debounced 150 ms upsert `ON CONFLICT (id)`; local: synchronous file write) |

Consequences: no partial updates, no DB indexes/constraints beyond the
state-table PK, last-writer-wins on the whole document, state size grows
with catalog + history (see §8 migration path).

## 2. Flowchart — how data moves

```mermaid
flowchart TD
    FC["FirstClub catalog<br/>(logged-in session, local Muse scanner)"]
    SCAN["POST /api/scan<br/>guest search attempt<br/>(401 today, logs limitation)"]
    INGEST["POST /api/ingest<br/>{rows, portal?, source?, at?}<br/>optional x-ingest-token"]
    ROWS["ingestRows(rows, portal, source, at)<br/>skip rows without fsn / price&gt;0 / mrp&gt;0"]
    PROD[("db.products<br/>fsn → product")]
    HIST[("db.history<br/>fsn → [points]")]
    META["db.lastScanAt / db.lastScanSource"]
    ANALYSE["analyse(product)<br/>median / min / threshold / verdict<br/>(derived, never stored)"]
    GOOGLE["Google Sign-In<br/>POST /api/auth/google"]
    USERS[("db.users[]")]
    SESS[("db.sessions<br/>token → userId")]
    PREFS[("db.prefs<br/>userId → fsn → pref")]
    ADMINDEF[("db.adminDefaults<br/>fsn → suggestion")]
    WITHPREFS["withPrefs(deal, user)<br/>own vs admin-suggested fields"]
    API["GET /api/deals · /api/products/:fsn<br/>/api/portals · /api/prefs"]
    UI["Browser UI<br/>At your price / Tracked / Waiting /<br/>Steals / Deals sections"]
    LOGS[("db.logs[] ring buffer 300")]
    OBS["shared observability<br/>/api/health · /api/metrics · /api/logs<br/>Grafana push (env-gated)"]
    SAVE["save() — whole state"]
    NEON[("Neon app_state_deals<br/>id=1, data jsonb")]
    FILE[("data/deals.json<br/>(local only)")]

    FC --> INGEST --> ROWS
    SCAN -. "if guest search opens" .-> ROWS
    ROWS -->|"upsert by fsn"| PROD
    ROWS -->|"append if price changed<br/>or first point of day; cap 200"| HIST
    ROWS --> META
    PROD --> ANALYSE
    HIST --> ANALYSE
    GOOGLE -->|"find/create by sub"| USERS
    GOOGLE -->|"random 24-byte hex token"| SESS
    SESS -->|"cookie deals_session → userId → user"| USERS
    USERS -->|"PUT /api/prefs (login)"| PREFS
    USERS -. "admin expected price<br/>also copied" .-> ADMINDEF
    ANALYSE --> WITHPREFS
    PREFS --> WITHPREFS
    ADMINDEF --> WITHPREFS
    WITHPREFS --> API --> UI
    ROWS --> LOGS
    PREFS --> LOGS
    LOGS --> OBS
    PROD --> SAVE
    HIST --> SAVE
    USERS --> SAVE
    SESS --> SAVE
    PREFS --> SAVE
    ADMINDEF --> SAVE
    LOGS --> SAVE
    META --> SAVE
    SAVE -->|"DATABASE_URL set"| NEON
    SAVE -->|"no DATABASE_URL"| FILE
    NEON -. "load at init()" .-> PROD
    FILE -. "load at startup" .-> PROD
```

## 3. ER diagram — logical entities

Keys: `PK` primary/logical key, `FK` foreign-key-like reference (code-enforced),
`UK` unique in practice. Types are JS/JSON types as stored.

```mermaid
erDiagram
    APP_STATE ||--|| STATE_DOC : "id = 1, data jsonb"
    STATE_DOC ||--o{ PRODUCT : "products[fsn]"
    STATE_DOC ||--o{ PRICE_POINT : "history[fsn][]"
    STATE_DOC ||--o{ USER : "users[]"
    STATE_DOC ||--o{ SESSION : "sessions[token]"
    STATE_DOC ||--o{ PREF : "prefs[userId][fsn]"
    STATE_DOC ||--o{ ADMIN_DEFAULT : "adminDefaults[fsn]"
    STATE_DOC ||--o{ LOG_ENTRY : "logs[] ring buffer"
    PRODUCT ||--o{ PRICE_POINT : "fsn"
    PRODUCT ||--o{ PREF : "fsn"
    PRODUCT ||--o| ADMIN_DEFAULT : "fsn"
    USER ||--o{ SESSION : "id"
    USER ||--o{ PREF : "id (userId)"
    PORTAL ||--o{ PRODUCT : "portal id (code constant)"

    APP_STATE {
        int id PK "always 1"
        jsonb data "whole state document"
    }
    PRODUCT {
        string fsn PK "map key, portal product id"
        string portal FK "firstclub today"
        string brand
        string name
        string qty
        string cat "category"
        number mrp
        number price "current"
        number off "percent off MRP"
        boolean stock "in stock"
        string updatedAt "ISO timestamp"
    }
    PRICE_POINT {
        string fsn FK "map key"
        string t "ISO timestamp"
        number price
        number off
        number mrp
    }
    USER {
        string id PK "crypto.randomUUID()"
        string sub UK "Google subject id"
        string name
        string email
        string role "admin or user, derived from email"
        string createdAt "ISO timestamp"
    }
    SESSION {
        string token PK "map key, 24 random bytes hex"
        string userId FK "users.id"
    }
    PREF {
        string userId FK "map key, users.id"
        string fsn FK "map key, products.fsn"
        number expectedPrice "nullable, min 1"
        boolean notWorth "0 entered = 1 + true"
        boolean tracked
        boolean uninterested
        string updatedAt "ISO timestamp"
    }
    ADMIN_DEFAULT {
        string fsn PK "map key, products.fsn"
        number expectedPrice "nullable entry deleted on clear"
        boolean notWorth
        string updatedAt "ISO timestamp"
    }
    LOG_ENTRY {
        string t "ISO timestamp"
        string level "info warn error"
        string msg "masked by observability module"
    }
    PORTAL {
        string id PK "code constant PORTALS"
        string name
        boolean enabled
    }
    STATE_DOC {
        string lastScanAt "nullable ISO timestamp"
        string lastScanSource "nullable, e.g. ingest source"
    }
```

## 4. Entities in detail

### 4.1 `products` — current catalog snapshot
`db.products: { [fsn]: product }`
`{fsn, portal, brand, name, qty, cat, mrp, price, off, stock, updatedAt}`

- **Key:** `fsn` (FirstClub product id; map key and field duplicate each other).
  One entry per fsn — a second portal reusing an fsn would collide today.
- **Written by:** `ingestRows()` only (via `POST /api/ingest`, or `scan()` if
  guest search ever works). Full overwrite per row, `updatedAt = ingest time`.
- **Read by:** `analyse()`, `dealsQuery()`, `GET /api/products/:fsn`,
  `setPref()` existence check, category list derivation.
- Rows missing `fsn`, or with `price <= 0` / `mrp <= 0`, are skipped on ingest.
  `off` defaults to `round((1 - price/mrp) * 100)`; `cat` defaults `'Other'`;
  `stock` defaults `true` unless explicitly `false`.
- Products are never deleted; out-of-stock (`stock: false`) are filtered out
  of deal lists but remain stored.

### 4.2 `history` — price points per product
`db.history: { [fsn]: [{t, price, off, mrp}] }` (chronological append)

- **Key:** composite in practice `(fsn, t)`; no point id.
- **Written by:** `ingestRows()` — append only when price changed vs last
  point **or** first point of a new day; capped at `HISTORY_MAX = 200`
  points/product (oldest dropped).
- **Read by:** `analyse()` (median/min/threshold/verdict), returned raw by
  `GET /api/products/:fsn`.
- Cardinality: 1 product → 0..200 points. A history key can exist only for
  an ingested fsn; products and history are created together.

### 4.3 `users` — Google sign-ins
`db.users: [{id, sub, name, email, role, createdAt}]`

- **Keys:** `id` (UUID, PK), `sub` (Google subject, unique lookup key on
  sign-in), `email` (not unique-enforced; determines role).
- **Written by:** `POST /api/auth/google` — create on first sign-in, else
  refresh `name`/`email`/`role`. `role` is **derived, not authoritative**:
  `roleFor(email)` = `admin` iff email is the owner email in `ADMIN_EMAIL`,
  recomputed on every request in `sessionUser()`.
- **Read by:** `sessionUser()`, `publicUser()` (`{id,name,email,role}` only
  ever leaves the server).

### 4.4 `sessions` — login sessions
`db.sessions: { [token]: userId }`

- **Key:** `token` = 24 random bytes hex; sent as `deals_session` cookie
  (HttpOnly, Secure, SameSite=Lax, Path = mount base path, 30-day Max-Age).
- **FK:** value → `users.id`. Lookup is linear scan of `users` by id.
- **Written by:** sign-in (insert), `POST /api/auth/logout` (delete).
  No server-side expiry timestamp — cookie Max-Age is the only lifetime;
  orphaned tokens (user deleted) resolve to `null` safely.
- Cardinality: 1 user → many sessions (one per sign-in/device).

### 4.5 `prefs` — per-user product preferences
`db.prefs: { [userId]: { [fsn]: pref } }`
`pref = {expectedPrice, notWorth, tracked, uninterested, updatedAt}`

- **Key:** composite `(userId, fsn)` — nested map keys.
- **FKs:** `userId` → `users.id`, `fsn` → `products.fsn`
  (`setPref()` throws `Product not found` for unknown fsn; product must
  exist before a pref can be created).
- **Written by:** `PUT /api/prefs` (single `{fsn, ...}` or bulk
  `{prefs: {fsn: patch}}`), login required. Partial patch semantics:
  only fields present in the patch change.
- `expectedPrice`: `null` = cleared; `0` stored as `1` + `notWorth: true`;
  otherwise clamped `>= 1`, rounded to 2dp, max 1,000,000.
- `uninterested` is personal only — never copied anywhere.
- **Read by:** `withPrefs()` (own expected/tracked/uninterested + diffs),
  `GET /api/prefs`. Drives At-your-price / Waiting / Tracked sections —
  **own prefs only**; admin suggestion never substitutes.

### 4.6 `adminDefaults` — admin suggested prices
`db.adminDefaults: { [fsn]: {expectedPrice, notWorth, updatedAt} }`

- **Key:** `fsn` (one suggestion per product).
- **Written by:** `setPref()` side-effect when the admin sets/clears an
  expected price (clear deletes the entry). The admin's own pref row in
  `prefs` is written too — this is a denormalised copy for display.
- **Read by:** `withPrefs()` as `adminSuggestedPrice`/`adminNotWorth`
  (separate label, visible signed-out), `GET /api/prefs`.
- Dependency: if admin clears, both `prefs[adminId][fsn].expectedPrice`
  and `adminDefaults[fsn]` clear together.

### 4.7 `logs` — in-state ring buffer
`db.logs: [{t, level, msg}]`, capped `LOG_MAX = 300` (oldest dropped).

- No key; append-only, read newest-first via admin-only `GET /api/logs`.
- Written by `log()` (ingest, scan, sign-in, pref changes, API errors);
  messages pass through the shared observability module's masking first.
- Note: observability also keeps its own in-memory metrics/logs and
  pushes to Grafana (env-gated) — that store is **not** in this state doc.

### 4.8 Scan metadata + code constants (not entities)
- `db.lastScanAt`, `db.lastScanSource`: scalars updated by every
  `ingestRows()` call; surfaced in `/api/deals`, `/api/portals`, health.
- `PORTALS` (`firstclub` enabled; `flipkart`/`amazon`/`bigbasket`/`zepto`
  disabled) and `SEARCH_TERMS` are **code constants**, not stored.
  `products.portal` references a portal id by string only.
- Categories are not an entity: derived per request as distinct
  `products[].cat` for the portal.

## 5. Derived (computed, never stored)

`analyse(product)` joins `products[fsn]` + `history[fsn]` →
`off, verdict (steal|good|ok|inflated), inflatedMrp, thresholdPrice,
expectedPrice (history median — not the user's), historyPoints,
historyMin, historyMedian`.

`withPrefs(deal, user)` joins that + `prefs[user.id][fsn]` +
`adminDefaults[fsn]` → `userExpectedPrice, adminSuggestedPrice,
adminNotWorth, expectedSource (own|admin|null), notWorth, tracked,
uninterested, diffFromExpected, diffFromExpectedPct, atOrBelowExpected`.

Section membership is derived from those fields in `dealsQuery()`:
At-your-price (`price <= own expected`), Waiting (`price > own expected`),
both own-only and excluding `notWorth`/`uninterested`.

## 6. Relations & cardinalities (summary)

| From | To | Via | Cardinality | Enforced by |
|---|---|---|---|---|
| `history[fsn][]` | `products[fsn]` | `fsn` | many points → 1 product (cap 200) | ingest creates both together |
| `prefs[userId][fsn]` | `users[].id` | `userId` | many prefs → 1 user | login required; keyed by session user |
| `prefs[userId][fsn]` | `products[fsn]` | `fsn` | many prefs → 1 product | `setPref` existence check |
| `adminDefaults[fsn]` | `products[fsn]` | `fsn` | 0..1 suggestion → 1 product | written only via admin `setPref` |
| `sessions[token]` | `users[].id` | `userId` value | many sessions → 1 user | sign-in insert; dangling = signed out |
| `products[fsn].portal` | `PORTALS[].id` | string | many products → 1 portal | convention only (ingest `portal` param) |
| `users[].sub` | Google account | `sub` | 1 user → 1 Google identity | lookup-or-create on sign-in |

No cascade deletes exist: nothing deletes users/products; clearing an
expected price nulls the pref field (pref row itself remains, keeping
tracked/uninterested), and clearing as admin deletes the
`adminDefaults` entry.

## 7. Logical indexes (today: map lookups / scans)

| Access pattern | Mechanism today | Real-DB equivalent |
|---|---|---|
| Product by fsn | O(1) map key | PK `(portal, fsn)` |
| History by fsn | O(1) map key, array scan for stats | index `(fsn, t)` |
| User by Google `sub` | linear scan `users.find` | unique index on `sub` |
| Session → user | O(1) token map + linear user scan | PK token, FK user_id |
| Prefs for user / pref by fsn | O(1) nested maps | PK `(user_id, fsn)` |
| Deals list (portal, stock, category, verdict, search, sort, page) | full scan + analyse every product per request | indexes on `(portal, cat)`, price/off; verdict stays computed or materialised |
| Categories for portal | full scan, distinct | index `(portal, cat)` |

## 8. If/when this becomes real tables

Trigger: state JSONB size / whole-document save cost, multi-instance
writes, or per-row queries (alerts on tracked items). Natural mapping —
same keys, no model change:

```sql
portals(id PK, name, enabled)
products(portal FK, fsn, brand, name, qty, cat, mrp, price, off,
         stock, updated_at, PK(portal, fsn))
price_history(portal, fsn, t, price, off, mrp,
              PK(portal, fsn, t), FK(portal, fsn) -> products)
users(id PK, sub UNIQUE, name, email, role, created_at)
sessions(token PK, user_id FK -> users, created_at, expires_at)
prefs(user_id FK -> users, fsn, portal,
      expected_price NULL, not_worth, tracked, uninterested, updated_at,
      PK(user_id, portal, fsn), FK(portal, fsn) -> products)
admin_defaults(portal, fsn, expected_price, not_worth, updated_at,
               PK(portal, fsn), FK(portal, fsn) -> products)
scan_meta(id PK, last_scan_at, last_scan_source)  -- or a scans table per ingest
logs(t, level, msg)  -- or drop; observability/Grafana already covers this
```

Migration notes: add `portal` to history/prefs/admin-default keys before
a second portal goes live (fsn alone may collide across portals); add
session expiry; keep `analyse()`/`withPrefs()` as the read model so the
API shape does not change.


## Alerts (v1.9, email digest v2.0)

`db.alerts[]` — `{id, userId, fsn, type: at_price|price_drop, price,
prevPrice, expected, name, brand, qty, at, seen, emailedAt}`. Written only by
`detectAlerts()` during ingest (price fell vs previous stored price;
`at_price` = crossed from above own expected to ≤ it, not not-worth;
else tracked items get `price_drop`; uninterested skipped). Capped at
1000 entries. Relations: `userId → users.id`, `fsn → products.fsn`
(name/brand/qty snapshotted so the alert reads well even if the product
changes). Read/marked-seen only by its owner via `/api/alerts`.
Email digest (v2.0): daily 17:30 IST scheduler emails each user their
unseen + `emailedAt == null` alerts (at_price + tracked price_drop) via
Gmail API; `emailedAt` stamped only on successful send (no duplicates,
failures retry). `db.lastDigestDateIST` (YYYY-MM-DD IST) records the
last completed digest day. Gmail env unset = nothing sent/stamped.
Derived, not stored: `spark` (last ≤20 history prices) on each deal.
Admin export (`/api/export`) serialises the whole state document minus
`sessions`.

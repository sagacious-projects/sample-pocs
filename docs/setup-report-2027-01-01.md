# Setup Report — Sample POCs / Collecting Polls

Detailed step-by-step record of everything set up on **1 January 2027** (IST),
from the first idea to the live public deployment. Written so the whole setup
can be understood, repeated, or handed over later.

> Secrets policy: no passwords, client secrets, tokens, or OTPs are recorded
> in this report or anywhere in this repo. Secret values live only in the
> hosting provider's secret environment settings.

---

## 1. The idea and requirements (as given)

1. Create a git repo for personal projects / sample POCs, to deploy for
   testing and feedback.
2. First POC: a **poll website** — users post polls, gather data from target
   groups, set a custom poll duration or standard **1 / 3 / 5 / 7 / 10 days**.
3. **JSON file storage is fine; no database, no persistent memory needed** —
   testing only. The webpage must clearly say it is a testing/draft app.
4. Later additions during the day:
   - **Google (Gmail) sign-in** to create polls, like GitHub's
     "Continue with Google"; first sign-in creates the account.
   - Initially name-only; then changed to **name + email**, because:
   - **Each poll response is emailed immediately to the poll creator**
     (the admin of that poll), so there is never a need for a database.
   - Sender: the projects Gmail account, via Gmail API.
   - A **prominent red sample/testing banner** at the top of the site while
     3–4 friends test it; to be removed after friend testing.
5. Cost constraint, stated explicitly: **everything free; never enable
   billing or paid services without explicit approval.**

## 2. Local repo and app build

1. Created a local git repo in the Muse workspace, first as
   `personal-projects` with `projects/poll-app`, then restructured the same
   day per instruction:
   - Repo renamed to **`sample-pocs`** — one main repo for multiple small
     trial applications, each in its own folder.
   - Poll app folder renamed to **`collecting-polls/`**.
2. Built `collecting-polls/` as a **zero-dependency Node.js app**
   (no `npm install` needed):
   - `server.js` — HTTP server, honours `PORT`, JSON-file storage in
     `data/polls.json` (created at runtime, gitignored).
   - `public/index.html`, `public/style.css`, `public/app.js` — UI.
   - `package.json`, `.env.example`, `README.md`.
3. Features implemented and tested locally:
   - Create poll: title, description, 2+ options, target group + tags.
   - Duration: preset 1/3/5/7/10 days, custom hours, or exact end datetime;
     polls auto-close at the end time.
   - One vote per browser; optional age group / location per vote.
   - Live results with percentages; filter by group / open / closed /
     "My polls"; CSV export per poll.
   - Testing/draft banner on the page (later made red, see §9).
4. A Muse-hosted test version was also created as a Space
   (slug `poll-app`) with a welcome/landing page, animated sample poll and a
   sign-in gate. Note: true Google OAuth cannot run inside the hosted
   Space, so real Gmail login exists only in this repo's public deployment.

## 3. Projects Gmail account

1. Created a new Gmail account for projects:
   **sagacious.projects@gmail.com**, display name **Sagacious Projects**.
2. Recovery email: the owner's main Gmail. Phone number step skipped.
3. Password was set by the owner personally in the browser; it is not
   recorded anywhere in this repo or report.
4. This account is used for: GitHub sign-in, Google Cloud, Render
   notifications, and sending poll-response emails.

## 4. GitHub account and repository

1. Created GitHub account via **Continue with Google**
   (sagacious.projects@gmail.com):
   - Username **`sagacious-projects`** (dots not allowed in usernames;
     plain `sagacious` was already taken).
   - Display name: Sagacious Projects. Country: India.
   - **No GitHub password exists** — always sign in with Google.
2. Created **public** repository **`sagacious-projects/sample-pocs`**
   with description "Sample POCs — small trial applications for testing and
   feedback. Draft/testing only, JSON file storage, no database."
   Created empty (no README/.gitignore/license initialisation).
3. Added the Muse workspace **SSH public key** to the GitHub account
   (Settings → SSH and GPG keys, title "Muse workspace") so code can be
   pushed from the workspace. Only the public key was entered; the private
   key never leaves the workspace.
4. Pushed local `main` to GitHub and verified via the GitHub API that the
   repo contents and commits are present.
   - Workspace note: git push works via `ssh.github.com:443` through the
     egress proxy with the explicit key file.

## 5. Google Cloud project and Google sign-in (OAuth)

1. Created Google Cloud project **"Sagacious Projects"**
   (project ID `sagacious-projects`) under sagacious.projects@gmail.com,
   after the owner explicitly agreed to the Google Cloud Terms and the
   Google API Services User Data Policy.
2. **Billing was NOT enabled. No card added. No paid services.**
3. Configured OAuth consent (Google Auth Platform):
   - App name **"Collecting Polls"**, External audience.
   - Support/developer email: sagacious.projects@gmail.com.
   - Basic scopes only (name, email).
4. Created Web OAuth client **"Collecting Polls Web"**:
   - Client ID (public identifier, safe to share, recorded in
     `collecting-polls/.env.example`):
     `699206873229-qsfovopiprpmtv3hmq7kmhgtflnto977.apps.googleusercontent.com`
   - Authorised JavaScript origins: `http://localhost:3000` first;
     `https://collecting-polls.onrender.com` added after deployment (§7).
   - No client secret is recorded in the repo.
5. App sign-in implementation (`server.js`):
   - Browser gets a Google ID token; server verifies it with Google and
     checks the audience matches `GOOGLE_CLIENT_ID`.
   - Stores name + email + Google subject ID; httpOnly session cookie.
   - Only signed-in users can create polls (verified: unauthenticated
     create returns 401); anyone with the link can vote; polls show the
     creator's name.
6. Consent app started in **Testing** mode (only listed test users could
   sign in; sagacious.projects@gmail.com was added as a test user).
   Publishing to Production is covered in §8.

## 6. Response emails instead of a database

1. Requirement: every submitted response is **emailed immediately to the
   poll creator**; no database ever needed for responses.
2. Changes made and pushed (commit `dd81b24`):
   - Google sign-in now captures creator **email** as well as name;
     landing-page copy updated to say so.
   - On each vote, the server emails the creator: the answer given,
     current results tally with percentages, and the poll end time.
   - Sending is via **Gmail API** from sagacious.projects@gmail.com.
   - Env vars expected (see `collecting-polls/.env.example`):
     `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`.
   - If those env vars are absent, mail is queued to `data/outbox.json`
     instead of sent (used for local testing; verified with a test vote).
3. Enabled the **Gmail API** in the Google Cloud project
   (APIs & Services → Library → Gmail API → Enable). Free; no billing.
4. Final credential setup is covered in §10.

## 7. Free public hosting on Render

1. Added `render.yaml` blueprint to the repo (commit `5fec756`):
   web service `collecting-polls`, Node runtime, free plan,
   root directory `collecting-polls`, start `node server.js`,
   `GOOGLE_CLIENT_ID` set, Gmail secret env vars marked `sync: false`
   (values entered only in Render's dashboard).
2. Owner agreed to Render's Terms/Privacy and signed up **with GitHub**
   (`sagacious-projects`). **No payment method added; free tier only.**
3. Granted Render's GitHub app access to **only the `sample-pocs`
   repository** (1 repository selected) — enables auto-deploy on push.
4. Created the free ($0/month) Node web service:
   - Name `collecting-polls`, branch `main`,
     root directory `collecting-polls`, start `node server.js`.
   - Render requires a build command, so a no-op `true` is used
     (the app has zero dependencies).
   - Env var `GOOGLE_CLIENT_ID` set; Gmail secrets added later (§10).
5. Deployed and verified live:
   **https://collecting-polls.onrender.com**
   (`/api/config` returns the Google client ID; home page returns 200).
6. Free-tier trade-offs (known and accepted): service sleeps after
   ~15 minutes idle (~1 minute wake), JSON data may reset on
   sleep/restart/redeploy, 750 free instance-hours/month.

## 8. Publishing Google sign-in to Production

1. Added the Render URL as an authorised JavaScript origin on the
   "Collecting Polls Web" OAuth client (localhost origin kept).
2. Publishing was initially blocked: Google required a home page URL and
   a privacy policy URL in Branding.
3. Added a privacy policy page to the app (commit `638feec`):
   **https://collecting-polls.onrender.com/privacy.html**
   (name/email use, response emails, no database, contact email).
4. Set Branding: home page `https://collecting-polls.onrender.com`,
   privacy policy link as above; saved.
5. Published the app: Audience now shows **"In production"**, External
   user type. No Google verification was required (basic scopes only),
   and billing remains disabled.
6. Result: **any friend can sign in with their Google account** — the URL
   can be shared directly for testing.

## 9. Red sample/testing banner

1. Requirement: the sample/testing note must have a **red background at
   the top** so it is unmistakable during testing by 3–4 friends;
   remove it after friend testing.
2. Implemented (commit `5b07a41`): a sticky red banner at the very top of
   every page —
   "🔴 SAMPLE / TESTING APPLICATION — for testing by a few friends only.
   Data may reset at any time; do not enter sensitive information."
   The smaller draft notices were also restyled red.
3. Pushed; Render auto-deployed; verified live on the site.

## 10. Email (Gmail sending) configuration — final step

**Result: completed 1 January 2027, ~16:20 IST.**

1. Code side was already done in §6 (immediate email per vote via Gmail
   API, queue-to-outbox fallback).
2. Credential setup — done step by step:
   - Created a dedicated OAuth client **"Collecting Polls Mail"**
     (Web application) in the Sagacious Projects Google Cloud project,
     with redirect URI `https://developers.google.com/oauthplayground`.
   - In Google OAuth Playground, configured "Use your own OAuth
     credentials" with that client, selected only scope
     `https://www.googleapis.com/auth/gmail.send`, and authorised as
     sagacious.projects@gmail.com.
   - Google showed an unverified-app warning (expected: gmail.send is a
     sensitive scope and the app is our own). The owner explicitly
     approved continuing past it; the consent screen showed only
     send-email permission, and consent was granted.
   - Exchanged the authorisation code for a **refresh token** in
     OAuth Playground.
   - Stored `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`,
     `GMAIL_REFRESH_TOKEN` **only** in the Render service's secret
     environment settings (collecting-polls → Environment) — never in
     chat, this report, or the repo. Verified present in the saved list.
   - Saving the env vars triggered a Render redeploy.

## 11. Commit history (main branch)

| Commit | What |
|---|---|
| `d2e783a` | Initial commit: poll app MVP |
| `b0048f4` | Restructure as sample-pocs / collecting-polls, testing notice, JSON-only note |
| `a15e8c7` | Google sign-in (name only), landing page, login required to create polls |
| `12f46a1` | Record Google OAuth client ID (public identifier) |
| `dd81b24` | Capture creator email; email each response immediately via Gmail API |
| `5fec756` | Render blueprint for free deployment |
| `638feec` | Privacy policy page for Google OAuth publishing |
| `5b07a41` | Prominent red sample/testing banner at top |
| `05f90bb` | This detailed setup report |
| (next) | Report updated with completed email configuration |

## 12. Accounts and URLs summary

- Projects Gmail: **sagacious.projects@gmail.com** (Sagacious Projects)
- GitHub: **github.com/sagacious-projects** (sign in with Google; no password)
- Repo: **github.com/sagacious-projects/sample-pocs** (public)
- Live app: **https://collecting-polls.onrender.com**
- Privacy policy: https://collecting-polls.onrender.com/privacy.html
- Google Cloud project: **Sagacious Projects** (`sagacious-projects`),
  billing **not** enabled
- Render: free web service `collecting-polls`, no payment method

### Fix after first friend test (same day)

First sign-in attempt by the owner failed with **Error 401: invalid_client**
("The OAuth client was not found"). Cause: the Client ID recorded during
initial setup was incorrect. Fix: read the exact Client ID of
"Collecting Polls Web" from Google Cloud Console
(`699206873229-qsfovopiprpmtv3hmq7kmhgtflnto977.apps.googleusercontent.com`),
confirmed authorised origins, updated `GOOGLE_CLIENT_ID` in Render
environment, redeployed, and corrected the ID in this repo
(`.env.example`, `render.yaml`, this report). Lesson: always copy Client
IDs directly from the console and verify sign-in end-to-end before sharing.

Also confirmed: the Google Cloud project name **"Sagacious Projects"** is
intentionally generic for future apps; each app gets its own OAuth client
inside the same project.

## 13. Known limitations / next steps

- Free Render service sleeps when idle; first visit after sleep is slow.
- JSON storage resets on restart/redeploy — acceptable for POC testing;
  response emails are the durable record.
- Remove the red testing banner after friend testing.
- Future POCs: add a new folder in this repo and a matching service entry
  in `render.yaml`.
- Optional future costs only if the owner chooses: custom domain,
  always-on hosting, a real database. Nothing paid is enabled.

## 11. Update — same day, evening: features + Neon database

Features added after the initial deployment (see git log for commits):
forms (radio/checkbox/short/rich-text long answers, multi-page with
progress rail, paste preformatted HTML retained safely), poll stats
visibility toggle (default show), creator cannot vote/fill own,
share links, closed-link message, two-month calendar end-date picker,
dashboard of own polls/forms with create-new flow, edit with
confirmation popup + versioning (v1, increments; response emails show
version), minimal theme, landing = headline + sign-in only.

### Why a database became necessary
JSON file storage on Render free tier is wiped on every redeploy and
restart — polls/forms/sessions disappeared (observed live 2027-01-01).
Response emails remained the durable copy until this change.

### Neon Postgres (free)
- Account: sagacious.projects@gmail.com via Continue with Google
- Organisation: Sagacious; project: collecting-polls
- Region: AWS Singapore (ap-southeast-1); branch: production;
  database: neondb; free plan, no payment method/billing
- Connection string stored ONLY as Render secret env `DATABASE_URL`
  on the collecting-polls service (never in repo/chat/docs)
- App code: `collecting-polls/server.js` — when `DATABASE_URL` is set,
  state is persisted to Neon via its HTTP SQL API
  (table `app_state`, one JSONB row); otherwise local JSON file
- Encryption: Neon encrypts at rest; TLS in transit (sslmode=require)
- Render free Postgres was rejected: it expires after 30 days;
  Neon free tier does not expire

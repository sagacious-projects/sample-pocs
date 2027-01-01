# AGENTS.md — guidance for AI coding agents working in this repo

This file is for Muse, Claude Code, Codex, and any other agent working
on **sample-pocs**. Read it before making changes. `CLAUDE.md` points here.

## What this repo is

- Public repo **github.com/sagacious-projects/sample-pocs**: a collection
  of small trial / proof-of-concept apps by Sagacious Projects.
- Each POC is a self-contained folder (first: `collecting-polls/`).
- Everything is **testing/draft**: no database, no persistent storage.
  Apps use local JSON files that may reset. Never put real/production
  data here.
- Owner: Nithin. Projects account: **sagacious.projects@gmail.com**
  (GitHub username `sagacious-projects`, sign in with Google — there is
  no GitHub password).

## Hard rules

1. **Free only.** Never enable billing, add a payment method, or use a
   paid service/tier without the owner's explicit approval.
2. **No secrets in the repo, chat, or docs.** Passwords, OAuth client
   secrets, refresh tokens, OTPs live only in the host's secret env
   settings (Render dashboard) or the owner's password manager.
   OAuth *Client IDs* are public identifiers and may be recorded.
3. **Copy Client IDs exactly from the console** and verify sign-in
   end-to-end before sharing. (Lesson from 2027-01-01: a wrongly recorded
   Client ID caused Google Error 401 invalid_client.)
4. Keep the testing/draft notice visible in each POC's UI until the
   owner says testing is done.
5. Prefer zero-dependency, simple code over frameworks for POCs.

## Current POC: collecting-polls

- Zero-dependency Node app in `collecting-polls/`
  (`server.js`, `public/`, JSON storage in `data/polls.json`, gitignored).
- Live: **https://collecting-polls.onrender.com** (Render free tier,
  auto-deploys on push to `main`; Render GitHub access limited to this
  repo; build command is no-op `true`, start `node server.js`,
  root directory `collecting-polls`).
- Google sign-in (name + email) required to create polls; anyone with a
  poll link can vote. Each vote is **emailed immediately to the poll
  creator** via Gmail API from sagacious.projects@gmail.com — that is
  the durable record; there is no database by design.
- Env vars: `GOOGLE_CLIENT_ID` (public), `GMAIL_CLIENT_ID`,
  `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` (secret, Render only).
  Without Gmail vars, mail queues to `data/outbox.json`.
- Red sample/testing banner at top of site — remove only after friend
  testing, when the owner says so.
- Privacy policy page: `collecting-polls/public/privacy.html`
  (required for Google OAuth publishing).

## Accounts / infrastructure (all free)

- Gmail: sagacious.projects@gmail.com (recovery = owner's main Gmail).
- GitHub: sagacious-projects (Continue with Google only).
- Google Cloud project: **"Sagacious Projects"** (`sagacious-projects`)
  — intentionally **generic for all future apps**; each app gets its own
  OAuth client inside it. Billing NOT enabled. Gmail API enabled.
  Consent app "Collecting Polls" published to Production.
- Render: free web service `collecting-polls`, no payment method.
  Blueprint in root `render.yaml`.

## Repo layout

- `collecting-polls/` — poll POC (own README inside)
- `docs/` — deployment notes and dated setup reports
  (start with `docs/setup-report-2027-01-01.md` for full history)
- `planning/` — TODOs and ideas (`planning/TODO.md`)
- `render.yaml` — Render blueprint for all POC services

## Adding a new POC

1. New folder `<poc-name>/` with app + README (how to run/deploy, where
   data lives, testing/draft notice).
2. Add a service entry to `render.yaml` (free plan).
3. If it needs Google sign-in/APIs: new OAuth client in the generic
   Sagacious Projects Google Cloud project; add its Render URL as an
   authorised origin; privacy page if publishing consent.
4. Update root `README.md` POC table and `planning/TODO.md`.

## Workflow

- Commit to `main` with clear messages; pushing auto-deploys Render.
- Update docs/planning in the same commit as the change they describe.
- After deploying, verify the live URL (home page + key endpoints).

- Collecting Polls storage: Neon Postgres free tier (project
  collecting-polls, AWS Singapore) via DATABASE_URL secret env on
  Render; JSON file only for local dev. Never commit connection
  strings. Deploys/restarts no longer wipe data.

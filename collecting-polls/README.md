# Collecting Polls (sample POC)

Create polls, target them at a group, collect votes, export results.

## Features (MVP)
- Create a poll: title, description, 2+ options
- Target group (e.g. "Hyderabad EV owners", "College students") + tags
- Duration: preset 1, 3, 5, 7 or 10 days, custom hours, or exact end date/time
- One vote per browser; polls close automatically at end time
- Live results with percentages; filter by target group / open / closed
- Optional respondent segment (age group, location) for data gathering
- CSV export per poll: `GET /api/polls/:id/export.csv`

## Login (Google)
Users sign in with their Google account (like "Continue with Google" on
GitHub). Their **name and email** are read and stored (plus Google's subject id
to recognise returning users); first sign-in creates the account.
Each vote is **emailed immediately to the poll creator** via Gmail API
(sender: sagacious.projects@gmail.com), so responses are delivered
without any database. Without Gmail env vars, mail queues to data/outbox.json.
Only signed-in users can create polls; anyone with the link can vote.
Signed-out visitors see a welcome/landing page with the sign-in card.

Already set up 2027-01-01 under sagacious.projects@gmail.com: Google Cloud
project "Sagacious Projects", consent app "Collecting Polls" (External),
Web client "Collecting Polls Web" (client ID in .env.example), authorised
origin http://localhost:3000. Add the deployed origin there when hosting.
Original setup steps:
1. APIs & Services -> Credentials -> Create OAuth client ID -> Web application
2. Authorised JavaScript origins: your deployed origin
   (e.g. `https://your-app.onrender.com`, and `http://localhost:3000` for local)
3. Set env `GOOGLE_CLIENT_ID=<client id>` on the server (see .env.example)

## Run locally
```bash
node server.js        # http://localhost:3000
```

## API
- `GET  /api/polls?group=&status=open|closed`
- `POST /api/polls` `{title, description, options[], targetGroup, tags[], durationDays | customHours | endsAt}`
- `GET  /api/polls/:id`
- `POST /api/polls/:id/vote` `{option, voterId, ageGroup?, location?}`

## Deploy
See ../docs/deployment.md. Zero dependencies; honours `PORT`.

> Testing/draft POC: data lives in a local JSON file (`data/polls.json`
> next to server.js, created at runtime). There is no database and no
> persistent storage — on most free hosts the disk is ephemeral, so
> polls/votes may reset on redeploy or restart. That is fine for testing.

## External services
Google Sign-In and Gmail API only. QR codes for share links are generated
locally in the browser by `public/qrcode.js` (no dependency, no external
QR service — the form link never leaves the site). WhatsApp sharing is a
plain `wa.me` link the user taps.

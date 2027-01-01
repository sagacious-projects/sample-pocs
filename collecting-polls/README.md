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

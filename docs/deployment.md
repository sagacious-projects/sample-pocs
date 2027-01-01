# Deployment options

## Push to GitHub (one-time)

```bash
cd personal-projects
git remote add origin https://github.com/<your-username>/personal-projects.git
git push -u origin main
```

Create the empty `personal-projects` repo on GitHub first (private is fine).

## Deploy a project for testing/feedback

- **Render** (free tier): New → Web Service → connect repo →
  Root Directory `projects/poll-app`, Build Command *(none)*,
  Start Command `node server.js`.
- **Railway / Fly.io**: point at `projects/poll-app`; `PORT` env is honoured.
- **Vercel/Netlify**: best for static frontends; the poll app's Node server
  needs a small adaptation to serverless functions.

Note: the poll app stores data in a local JSON file. On free hosts the disk
is ephemeral, so votes reset on redeploy/restart. For real data collection,
swap `data/polls.json` for a hosted DB (e.g. Supabase/Postgres) — the API
surface in `server.js` is intentionally small to make that easy.

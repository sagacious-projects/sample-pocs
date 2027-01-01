# TODO

## Testing accounts + test suite (added 2027-01-01, for later)

- [ ] Create **2 dedicated Gmail test accounts** for testing all future
      POCs/projects (e.g. a "creator/admin" tester and a "friend/voter"
      tester), so testing never uses personal accounts.
  - Record only the email addresses here once created — never passwords.
  - Recovery email should be sagacious.projects@gmail.com.
- [ ] Build a **test suite** for collecting-polls (and reuse the pattern
      for future POCs):
  - Unit/API tests that run locally with zero dependencies if possible
    (Node's built-in test runner).
  - End-to-end checks using the 2 test Gmail accounts: sign in, create
    poll, vote as second user, verify response email arrives.
  - Smoke test for the live Render URL (home page, /api/config,
    privacy page).
- [ ] Decide how test credentials are stored for CI/local runs
      (secret env vars only, never committed).

## Collecting Polls

- [ ] Friend testing with 3-4 friends via
      https://collecting-polls.onrender.com
- [ ] Remove the red sample/testing banner after friend testing.
- [ ] Verify response email end-to-end (create poll -> vote -> email).

## General

- [ ] Keep everything free; never enable billing/paid services without
      the owner's explicit approval.
- [ ] New POCs: own folder + README + Render service entry in render.yaml
      + own OAuth client in the generic "Sagacious Projects" Google
      Cloud project.

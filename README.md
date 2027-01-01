# Sample POCs

A public collection of small trial / proof-of-concept applications by
Sagacious Projects. Each POC lives in its own folder and can be deployed
independently for testing and gathering feedback.

> ⚠️ **Testing / draft applications.** Everything here is experimental.
> There is no database and no persistent storage — apps that need data
> use local JSON files, which may reset on redeploy or restart.
> Do not rely on these for real/production data.

## POCs

| Folder | Description |
|---|---|
| [collecting-polls](collecting-polls/) | Post polls for target groups, set custom or 1-10 day durations, collect votes, export CSV |

## Adding a POC

1. Create a new folder `<poc-name>/` with the app and its own README
2. Note in the README how to run/deploy it and where its data lives
3. Commit and push

## Deployment

See [docs/deployment.md](docs/deployment.md).

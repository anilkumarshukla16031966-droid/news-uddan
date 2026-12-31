# Deployment status and safe rollout

This is an isolated upload bundle, not a live deployment. The original working folder and production code/configuration were not changed while preparing it. The ZIP excludes runtime news/settings data, secrets, private backups, `node_modules`, and `render.yaml`.

## Recommended path

1. Keep this ZIP as a separate project/release. First test it locally with Node.js 18+: `npm test`, then `npm start`.
2. Render's documented Web Service sources are a connected Git-provider repository, a public Git repository URL, or a prebuilt Docker image; raw ZIP upload is not the documented source flow. Extract this ZIP into a Git repository and push it to a **separate staging branch/repository** for review.
3. Create/use a staging service only if you want a separate test site. A newly created service will not change the existing public site, domain, or ad inventory.
4. For an intentional update of the current production site, use its existing repository/service path only after reviewing a diff and taking a verified backup. Preserve its current environment variables, domain, persistent disk/mount, `DATA_DIR`, live settings/news, and ad configuration. Do not copy sample secrets or empty runtime data over production.
5. After the owner deploys through the correct Render service, check `/api/meta` for the 17 feeds and three-minute refresh cadence. Verify public RSS items and their source links in business, sports, entertainment, and Lucknow/UP categories. Also verify existing Admin behavior, ads, and persistence before considering rollout complete.

## Release limits

- Local verification: 79/79 tests, 40 root JavaScript files passed syntax checks, and an isolated smoke check parsed 17/17 configured feeds. Network/publisher behavior can later change.
- The current production service was not deployed by this package operation and may still have its prior feed configuration.
- This public RSS wire is not the saved `ownNews` autopublisher. A three-minute refresh checks for source changes but cannot guarantee a new publisher item each time.
- Never commit `.env`, passwords, API keys, bot tokens, production data, or private backups. Configure credentials only in a private host environment.
- Follow [`UPLOAD-TO-RENDER-HI.md`](UPLOAD-TO-RENDER-HI.md) for the detailed Hindi upload checklist.

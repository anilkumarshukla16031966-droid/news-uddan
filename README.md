# News Uddan — Admin Workflow v2

This is a separate, non-deployed working copy for the simplified Admin, story search/edit, thumbnail upload, original-plus-Hindi localization, private data safeguards, and explicitly commanded Telegram workflow.

## Start here

- Hindi setup and safety guide: [`README-ADMIN-WORKFLOW-HI.md`](README-ADMIN-WORKFLOW-HI.md)
- Environment template: [`.env.example`](.env.example)
- Test report: [`QA-REPORT-ADMIN-V2.md`](QA-REPORT-ADMIN-V2.md)

Older feature notes and QA reports in the ZIP are historical snapshots; this README, `README-ADMIN-WORKFLOW-HI.md`, `DEPLOY.md`, and `QA-REPORT-ADMIN-V2.md` are authoritative for this build.

## Important status

- No live News Uddan data was edited and this project has not been deployed.
- Admin login, Telegram, translation, media upload, scheduled publishing, and video generation are disabled or fail-closed until separately configured.
- The included translation-provider file is a nonfunctional adapter template. Non-Hindi stories are not published without a working Hindi translation.
- Telegram messages only publish after an allowlisted private account sends an explicit `/publish` (or `/video` for the separately gated silent-caption mode).
- Persistent media cleanup is disabled until an operator verifies the actual mount/capacity and sets the explicit verification flag.
- The ZIP is intended to contain project files at its root; it does not contain runtime `data/`, settings, private backups, media, credentials, or the user’s live news.

This project has no external dependencies; Node.js 18 or newer is required.
